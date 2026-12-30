const WebSocket = require("ws");
const { isDeepStrictEqual } = require("node:util");
const { setTimeout: delay } = require("node:timers/promises");
const {
  validate,
  local,
  modelTool,
  modelSteps,
  UnsupportedCommand,
} = require("./commands");
const { checkPlan } = require("./controls/guard");
const { matchLabel, readWords } = require("./pointing");
const { isLoud } = require("./speech");
const { google, router } = require("./gemini-wire");
const { liveModels } = require("./providers");
const { googleLocationError } = require("./trouble");
const { Mission, instructionsFor } = require("./mission");

const jpeg = "data:image/jpeg;base64,";
const frameInterval = 1000;
// Google can split a word as easily as it splits two words. Only restore
// a space at a transcript boundary if the visible text for this same turn
// agrees character for character. Never use it to interpret a command.
const spacingLimit = 16384;
function finalReply({ reply, written, splits }) {
  if (!written || !splits?.size || written.length <= reply.length) return reply;
  let at = 0;
  for (let i = 0; i < written.length; i++) {
    if (written[i] === reply[at]) at++;
    else if (written[i] !== " " || written[i - 1] === " " || !splits.has(at))
      return reply;
  }
  return at === reply.length ? written : reply;
}

// Before the socket opens, a transport error says nothing about the API key.
// Match only known codes. The error text can contain a credential or URL.
function openingFailure(code) {
  switch (code) {
    case "ECONNREFUSED":
      return "The Gemini Live connection was refused. Check your network or proxy settings.";
    case "ENETUNREACH":
    case "EHOSTUNREACH":
    case "ENETDOWN":
      return "Could not reach Gemini Live. Check your network or proxy settings.";
    case "CERT_NOT_YET_VALID":
    case "CERT_HAS_EXPIRED":
    case "CERT_REVOKED":
    case "CERT_UNTRUSTED":
    case "CERT_REJECTED":
    case "CERT_SIGNATURE_FAILURE":
    case "DEPTH_ZERO_SELF_SIGNED_CERT":
    case "SELF_SIGNED_CERT_IN_CHAIN":
    case "UNABLE_TO_GET_ISSUER_CERT":
    case "UNABLE_TO_GET_ISSUER_CERT_LOCALLY":
    case "UNABLE_TO_VERIFY_LEAF_SIGNATURE":
    case "ERR_TLS_CERT_ALTNAME_INVALID":
      return "Could not verify the Gemini Live server certificate. Check your device clock or contact your network administrator.";
    default:
      return "Gemini Live connection failed. Try again.";
  }
}

// One capture at a time. Skip unchanged background frames.
// A tool result must never be paired with a frame taken before the action.
class ScreenStream {
  constructor(frame, send, error, displayVersion = () => 0) {
    this.frame = frame;
    this.displayVersion = displayVersion;
    this.send = send;
    this.error = error;
    this.lastSent = -Infinity;
    this.controller = new AbortController();
  }
  close() {
    clearTimeout(this.timer);
    this.controller.abort();
    this.previous = null;
  }
  async update(inline = false, fresh = false) {
    const { signal } = this.controller;
    while (this.reading) await this.reading;
    if (signal.aborted) return;
    clearTimeout(this.timer);
    this.reading = this.capture(signal, inline, fresh);
    try {
      return await this.reading;
    } finally {
      this.reading = null;
      if (!signal.aborted && this.continuous)
        this.timer = setTimeout(
          () => this.update().catch(this.error),
          frameInterval,
        );
    }
  }
  async capture(signal, inline, fresh) {
    let frame = await this.frame(this.continuous, fresh);
    // Matching pixels on two screens don't make them the same target.
    const unchanged = () =>
      this.previous === frame && this.version === this.displayVersion();
    // Gemini's ordered content and tool responses accept an inline image.
    // This keeps a new observation tied to the exact request that needs it.
    if (inline && !signal.aborted) {
      if (!frame?.startsWith(jpeg))
        throw Error("Missing Gemini Live screen frame.");
      this.previous = frame;
      this.version = this.displayVersion();
      return frame.slice(jpeg.length);
    }
    if (signal.aborted || !frame || unchanged()) return;
    const wait = this.lastSent + frameInterval - performance.now();
    if (wait > 0) {
      // A just-completed action may still have the same view. In that case
      // we already returned above, without holding up the tool response.
      await delay(Math.ceil(wait), null, { signal }).catch(() => {});
      if (signal.aborted) return;
      frame = await this.frame(this.continuous);
    }
    if (signal.aborted || !frame || unchanged()) return;
    if (!frame.startsWith(jpeg))
      throw Error("Gemini Live needs a JPEG screen frame.");
    this.send(frame.slice(jpeg.length));
    this.lastSent = performance.now();
    this.previous = frame;
    this.version = this.displayVersion();
  }
}

class Gemini {
  constructor(key, callbacks, Socket = WebSocket) {
    Object.assign(this, callbacks);
    this.Socket = Socket;
    this.direct = this.provider === "gemini";
    if (!liveModels[this.provider]?.includes(this.model))
      throw Error("Choose a Gemini Live model in Settings.");
    if (
      !key ||
      (!this.direct && !key.startsWith("sk-or-")) ||
      (this.direct && key.startsWith("sk-"))
    )
      throw Error(
        this.direct
          ? "Add a Google Gemini API key in Settings."
          : "Add an OpenRouter API key in Settings.",
      );
    this.wire = (this.direct ? google : router)(
      key,
      this.model,
      this.preferences,
      modelTool(this),
      instructionsFor(this),
    );
    this.rate = this.wire.rate;
    this.seen = new Set();
  }
  async voiceReady() {
    await this.connect();
  }
  connect() {
    if (this.closed) return Promise.resolve();
    return (this.connection ??= this.open());
  }
  open(retry = true) {
    return new Promise((resolve, reject) => {
      const { url, headers } = this.wire;
      const ws = (this.ws = new this.Socket(url, {
        headers,
        perMessageDeflate: false,
        handshakeTimeout: 10000,
      }));
      const current = () => !this.closed && ws === this.ws;
      const fail = (message) => {
        if (!current()) return;
        if (this.ready) this.fail(message);
        else {
          reject(Error(message));
          this.disconnect();
        }
      };
      const setup = () => this.send(this.wire.setup(this.handle));
      this.finishConnect = resolve;
      this.timeout = setTimeout(
        () => fail("Gemini Live connection timed out."),
        15000,
      );
      const retryHandshake = () => {
        // No session was established, so no input or action is replayed.
        this.finishConnect = null;
        this.disconnect({ keepDeadline: true });
        const retrying = delay(400).then(() =>
          this.closed || this.connection !== retrying
            ? undefined
            : this.open(false),
        );
        this.connection = retrying;
        resolve(retrying);
      };
      let opened = false;
      ws.on("open", () => {
        opened = true;
        if (current() && this.direct) setup();
      });
      ws.on("error", (error) => {
        if (!current()) return;
        // The socket URL may contain a key. Never display the raw error.
        // ws emits a code-less handshake timeout before the setup timer fires.
        if (
          !opened &&
          (error?.code === "ETIMEDOUT" ||
            error?.message === "Opening handshake has timed out")
        )
          return fail("Gemini Live connection timed out.");
        switch (error?.code) {
          case "ECONNRESET":
            if (retry && !opened) return retryHandshake();
            return fail(
              "Gemini Live connection was reset. Check your network and try again.",
            );
          case "ENOTFOUND":
          case "EAI_AGAIN":
            return fail(
              "Could not resolve the Gemini Live server. Check your network and DNS.",
            );
          default:
            if (!opened) {
              const message = openingFailure(error?.code);
              return fail(this.tr?.(message) ?? message);
            }
            fail(
              "Gemini Live connection failed. Check your network and API key.",
            );
        }
      });
      ws.on("unexpected-response", (_, res) => {
        res.resume();
        if (!current()) return;
        if (retry && res.statusCode === 503) return retryHandshake();
        fail(
          {
            401: "Check your Gemini Live provider key.",
            402: "OpenRouter needs more credits.",
            403: "Check your API key and access to this Live model.",
            429: "Gemini Live rate limit reached. Try again shortly.",
            503: "Gemini Live is temporarily unavailable. Try again shortly.",
          }[res.statusCode] ||
            "Gemini Live refused the connection (" + res.statusCode + ").",
        );
      });
      ws.on("close", (code, reason) => {
        if (!current()) return;
        if (this.direct && code === 1007) {
          const message = googleLocationError(reason?.toString());
          if (message) return fail(this.tr?.(message) ?? message);
        }
        fail(
          code === 1008 || code === 1007
            ? "Check your API key and access to " + this.model + "."
            : "Gemini Live disconnected. Start again to reconnect.",
        );
      });
      ws.on("message", (data) => {
        if (!current()) return;
        let event;
        try {
          event = this.wire.read(JSON.parse(data));
        } catch {
          return fail("Invalid Gemini Live message.");
        }
        if (event.error)
          return fail(
            "Gemini Live request failed. Check model access and quota.",
          );
        if (event.setup) return setup();
        if (event.ready && !this.ready) {
          clearTimeout(this.timeout);
          this.ready = true;
          this.finishConnect = null;
          this.screen = new ScreenStream(
            // Whether somebody asked for something, or it's only listening.
            (background, fresh) =>
              fresh
                ? this.frame(background, !!this.turn, true)
                : this.frame(background, !!this.turn),
            (data) => this.send(this.wire.image(data)),
            (e) => fail(e.message),
            this.displayVersion,
          );
          if (this.streaming) this.startVideo();
          resolve();
          return;
        }
        if (this.ready) this.receive(event).catch((e) => fail(e.message));
      });
    });
  }
  send(message) {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(message));
  }
  startVideo() {
    const screen = this.screen;
    screen.continuous = true;
    screen.update().catch((e) => {
      if (screen === this.screen) this.fail(e.message);
    });
  }
  audio(bytes) {
    if (this.closed || !this.ready) return;
    const data = Buffer.from(bytes);
    if (data.length !== this.rate / 25) return;
    if (!this.streaming) {
      this.streaming = true;
      this.startVideo();
    }
    // Bound the backlog on a slow uplink. Acting on seconds-old input is unsafe.
    if (this.ws.bufferedAmount > 1024 * 1024)
      return this.fail("Gemini Live upload stalled. Check your connection.");
    this.send(this.wire.audio(data.toString("base64")));
    // OpenRouter can deliver speech_stopped without a speech_started event.
    // Cancel a running batch locally while the provider detects the new turn.
    if (!this.direct && this.turn) {
      this.loud = isLoud(data) ? this.loud + 1 : 0;
      if (this.loud >= 4) this.barge();
    }
  }
  begin(text) {
    this.turn?.controller.abort();
    const turn = (this.turn = {
      rounds: 0,
      reply: "",
      controller: new AbortController(),
      mission: Mission.start(this, text, "gemini"),
    });
    this.loud = 0;
    this.arm();
    this.prepare?.();
    this.status("Thinking…");
    this.deadline(turn);
    return turn;
  }
  // Count only pauses after delivered characters. Reserving time for the
  // whole string would also extend approval waits and stalled actions.
  typingPause(ms) {
    if (this.turn?.pending) this.turn.pacing += ms;
  }
  deadline(turn) {
    clearTimeout(this.timer);
    turn.pacing = 0;
    const expire = () => {
      if (this.turn !== turn) return;
      if (turn.pacing) {
        this.timer = setTimeout(expire, turn.pacing);
        turn.pacing = 0;
        return;
      }
      this.fail("Gemini Live timed out. Start again to retry.");
    };
    this.timer = setTimeout(expire, 30000);
  }
  async ask(text) {
    if (this.closed) return;
    const turn = this.begin(text);
    turn.preparing = true;
    await this.connect();
    if (this.turn !== turn) return;
    const data = await this.screen.update(this.direct || !!turn.mission);
    if (this.turn !== turn) return;
    if (!this.screen.previous?.startsWith(jpeg))
      throw Error("Gemini Live needs a JPEG screen frame.");
    this.expect(turn, text);
    const frame = this.screen.previous;
    const hint = this.observe && (await this.observe(frame));
    if (this.turn !== turn) return;
    turn.invoke = this.bind?.(frame);
    turn.mission?.observe(frame, this.screen.version);
    turn.observed = true;
    turn.preparing = false;
    for (const message of this.wire.text(
      hint ? hint + "\n" + text : text,
      data,
    ))
      this.send(message);
  }
  // Only constrain the next tool call. A transcript never triggers input by itself.
  expect(turn, raw) {
    if (turn.rounds || typeof raw !== "string") return;
    const text = raw
      .trim()
      .replace(/[.!?]+$/, "")
      .trim();
    const step = local(text, this.language);
    const newTab = step?.action === "press" && step.text === "primary+t";
    turn.builtin =
      step?.action === "scroll" || newTab || /^press space$/i.test(text)
        ? step
        : null;
    turn.target = /^(?:point (?:at|to)|highlight) (?:the )?(.{1,120})$/i.exec(
      text,
    )?.[1];
    const frame = turn.requestFrame ?? this.screen?.previous;
    if (turn.target && frame) {
      turn.reading = this.findLabel(
        frame,
        turn.target,
        turn.controller.signal,
        turn,
      );
    }
  }
  // Transcript fragments refine the target on one frame. Read its words once
  // per turn, so the cache ends with the turn.
  findLabel(frame, text, signal, turn = {}) {
    if (turn.ocr?.frame !== frame)
      turn.ocr = { frame, words: this.readWords(frame, signal) };
    return turn.ocr.words.then(
      (r) => r && matchLabel(r.words, text, r.width, r.height),
    );
  }
  readWords(frame, signal) {
    return readWords(frame, signal);
  }
  async receive(e) {
    if (e.resume) this.handle = e.resume.resumable ? e.resume.newHandle : null;
    if (e.renew) {
      this.renew = true;
      return this.renewIfIdle();
    }
    if (e.cost != null) this.cost?.(e.cost);
    if (e.started) this.speaking = true;
    if (
      e.started ||
      e.interrupted ||
      e.cancelled?.some((id) => this.turn?.pending?.has(id))
    ) {
      this.barge();
      return;
    }
    if (e.spoken && this.streaming) {
      this.speaking = false;
      if (!this.turn) {
        // Video keeps arriving during recognition and planning. A newer
        // layout cannot confirm the target of the first spoken action.
        const turn = this.begin();
        turn.requestFrame = this.screen?.previous;
        turn.requestVersion = this.screen?.version;
      }
    }
    const turn = this.turn;
    // Never let a frame, a greeting or a late response initiate desktop input.
    if (!turn || turn.preparing) return;
    if (e.transcript && this.streaming) {
      // Google streams input transcription in fragments; OpenRouter sends it whole.
      turn.heard = this.direct
        ? (turn.heard || "") + e.transcript
        : e.transcript;
      this.expect(turn, turn.heard);
      turn.mission?.setGoal(turn.heard);
    }
    if (e.visible && turn.written !== null) {
      const text = (turn.written ?? "") + e.visible;
      turn.written = text.length <= spacingLimit ? text : null;
    }
    if (e.delta) {
      if (this.direct && turn.reply && turn.reply.length < spacingLimit)
        (turn.splits ??= new Set()).add(turn.reply.length);
      turn.reply += e.delta;
      if (!turn.mission) this.status(turn.reply);
      // Audio playback can outlast the transcript by more than a second.
      if (
        !turn.mission &&
        !turn.previewed &&
        !turn.rounds &&
        turn.reply.trim()
      ) {
        turn.previewed = true;
        this.preview?.(turn.reply);
      }
      this.deadline(turn);
    }
    if (e.calls?.length) return this.execute(turn, e.calls);
    if (e.done) {
      // Native NON_BLOCKING tools close the originating model turn before
      // generating a follow-up. The router folds the calls into response.done.
      if (turn.toolTurn) {
        turn.toolTurn = false;
        return;
      }
      if (turn.pending) return;
      if (turn.mission && !(turn.builtin || turn.target)) {
        if (++turn.rounds >= turn.mission.limit)
          throw Error("Paused. Ask to continue.");
        const { feedback } = turn.mission.claimText();
        turn.preparing = true;
        const shot = await this.missionScreen(turn, true);
        if (this.turn !== turn) return;
        turn.preparing = false;
        for (const message of this.wire.text(
          [feedback, shot.hint].filter(Boolean).join("\n"),
          shot.data,
        ))
          this.send(message);
        return;
      }
      turn.controller.abort();
      this.turn = null;
      clearTimeout(this.timer);
      this.done(finalReply(turn).trim() || "Done");
      this.renewIfIdle();
    }
  }
  renewIfIdle() {
    if (!this.renew || this.turn || this.speaking || this.closed) return;
    this.renew = false;
    this.disconnect();
    this.connect().catch((err) => this.fail(err.message));
  }
  async execute(turn, calls) {
    if (calls.every((c) => this.seen.has(c.id))) return;
    const single = !!(turn.builtin || turn.target);
    if (turn.mission && !single) return this.executeMission(turn, calls);
    if (single && turn.pending) return;
    if (turn.rounds + calls.length > 20)
      throw Error("Paused. Ask to continue.");
    if (turn.pending) return this.tooEarly(turn, calls);
    const ids = new Set();
    const corrections = [];
    const batches = [];
    for (const c of calls) {
      if (
        c.name !== "desktop" ||
        typeof c.id !== "string" ||
        !c.id ||
        ids.has(c.id) ||
        this.seen.has(c.id)
      )
        throw Error("Invalid Gemini Live tool call.");
      ids.add(c.id);
      try {
        const steps = modelSteps(
          c.args?.steps,
          this,
          single ? null : turn.invoke,
        );
        batches.push(this.bind && !single ? checkPlan(steps) : steps);
      } catch (error) {
        if (
          single ||
          !(error instanceof UnsupportedCommand) ||
          (turn.corrections || 0) >= 2
        )
          throw error;
        corrections.push({
          id: c.id,
          name: "desktop",
          response: {
            output:
              "Nothing ran in this call. " +
              error.message +
              (error.hint ? ". " + error.hint : ""),
          },
        });
      }
    }
    if (this.bind && !single && batches.length > 1)
      throw Error("Paused · Waiting for a new screen.");
    if (!this.screen.previous)
      throw Error("Waiting for a screen image. Retry your request.");
    if (
      turn.requestFrame &&
      turn.requestVersion !== this.screen.displayVersion()
    )
      throw Error("Paused · The target changed. Ask again.");
    if (corrections.length) {
      // Do not run any step in a turn that mixed in an unsupported command.
      turn.corrections = (turn.corrections || 0) + 1;
      turn.pending = ids;
      turn.toolTurn = this.direct;
      turn.rounds += calls.length;
      for (const id of ids) this.seen.add(id);
      const results = calls.map(
        (c) =>
          corrections.find((entry) => entry.id === c.id) || {
            id: c.id,
            name: "desktop",
            response: {
              output:
                "Nothing ran in this batch because another step was unsupported. Retry with supported steps only.",
            },
          },
      );
      try {
        this.arm();
        const data = await this.screen.update(this.direct);
        if (this.turn !== turn) return;
        const frame = this.screen.previous;
        const hint = this.observe && (await this.observe(frame));
        if (this.turn !== turn) return;
        turn.invoke = this.bind?.(frame);
        // The new picture and its names are what the next call is about.
        turn.observed = true;
        if (turn.early) results.push(...turn.early.splice(0));
        if (hint) results.at(-1).response.output += "\n" + hint;
        turn.pending = null;
        this.deadline(turn);
        for (const message of this.wire.results(results, data))
          this.send(message);
      } catch (e) {
        if (this.turn === turn) throw e;
      }
      return;
    }
    if (single) {
      const first = batches[0][0];
      if (turn.builtin) {
        if (first.action !== turn.builtin.action)
          throw Error("Action did not match the spoken command.");
        // Correct the command without dropping a reason to ask for review.
        const step = { ...turn.builtin };
        if (first.effect !== "none") step.effect = first.effect;
        batches[0] = validate([step]);
      } else if (!["label", "box"].includes(first.action)) {
        throw Error("A pointing request can only draw a marker.");
      } else batches[0] = [first];
    }
    // Live providers can retry an action with a new call ID before the
    // updated screen arrives. Don't apply an identical input twice.
    const comparison = batches.map(
      (steps) => turn.invoke?.forComparison?.(steps) ?? steps,
    );
    const repeat =
      batches.flat().some((s) => s.action !== "wait") &&
      isDeepStrictEqual(turn.previous, comparison);
    if (repeat && turn.skipped) {
      this.turn = null;
      clearTimeout(this.timer);
      this.done("Paused a repeated action. Ask to continue.");
      this.renewIfIdle();
      return;
    }
    turn.previous = comparison;
    turn.skipped = repeat;
    turn.pending = ids;
    turn.toolTurn = this.direct;
    turn.rounds += calls.length;
    for (const id of ids) this.seen.add(id);
    const results = [];
    try {
      // Live audio has no initial text turn. Keep the first lookup local.
      if (!turn.observed && this.observe) {
        const frame = turn.requestFrame ?? this.screen.previous;
        turn.requestFrame = null;
        await this.observe(frame, false);
        if (this.turn !== turn) return;
        turn.invoke = this.bind?.(frame);
        turn.observed = true;
      }
      for (const [i, steps] of batches.entries()) {
        const skip = repeat || (i > 0 && single);
        let input = steps;
        if (!skip && turn.target && turn.reading) {
          const point = await turn.reading;
          if (this.turn !== turn) return;
          if (point)
            input = validate([
              { action: "label", text: turn.target, ...point },
            ]);
        }
        const output = skip
          ? "This action already ran. The duplicate was skipped. Stop and wait for a new request."
          : await (this.bind ? turn.invoke(input) : this.act(input));
        if (this.turn !== turn) return;
        turn.corrections = 0;
        if (turn.invoke?.unsent?.()) {
          // Nothing ran, so it isn't done, and the same call isn't a repeat.
          if (single) throw Error("Paused · The target changed. Ask again.");
          turn.previous = null;
        }
        results.push({
          id: calls[i].id,
          name: "desktop",
          response: { output: output || "Executed" },
        });
      }
      // The app already knows when an exact one-step request is complete.
      // Acknowledge it without asking the model to act or narrate again.
      if (single) {
        for (const message of this.wire.results(results, null, true))
          this.send(message);
        this.turn = null;
        turn.controller.abort();
        clearTimeout(this.timer);
        this.done(turn.target ? "Marked · " + turn.target : "Done");
        this.renewIfIdle();
        return;
      }
      this.arm();
      const data = await this.screen.update(this.direct);
      if (this.turn !== turn) return;
      const frame = this.screen.previous;
      const hint = this.observe && (await this.observe(frame));
      if (this.turn !== turn) return;
      turn.invoke = this.bind?.(frame);
      if (turn.early) results.push(...turn.early.splice(0));
      if (hint) results.at(-1).response.output += "\n" + hint;
      turn.pending = null;
      this.deadline(turn);
      for (const message of this.wire.results(results, data))
        this.send(message);
    } catch (e) {
      if (this.turn === turn) throw e;
    }
  }
  async missionScreen(turn, fresh) {
    this.arm();
    const data = await this.screen.update(true, fresh);
    if (this.turn !== turn) return;
    const frame = jpeg + data;
    const hint = this.observe && (await this.observe(frame));
    if (this.turn !== turn) return;
    turn.invoke = this.bind?.(frame);
    turn.observed = true;
    turn.mission.observe(frame, this.screen.version);
    return { data, hint };
  }

  async executeMission(turn, calls) {
    const { mission } = turn;
    if (turn.rounds + calls.length > mission.limit)
      throw Error("Paused. Ask to continue.");
    if (turn.pending) return this.tooEarly(turn, calls);
    const [call] = calls;
    if (
      calls.length !== 1 ||
      call.name !== "desktop" ||
      typeof call.id !== "string" ||
      !call.id ||
      this.seen.has(call.id)
    )
      throw Error("Invalid Gemini Live tool call.");
    if (
      turn.requestFrame &&
      turn.requestVersion !== this.screen.displayVersion()
    )
      throw Error("Paused · The target changed. Ask again.");
    turn.pending = new Set([call.id]);
    turn.toolTurn = this.direct;
    turn.rounds++;
    this.seen.add(call.id);
    try {
      if (!turn.observed) {
        const frame = turn.requestFrame ?? this.screen.previous;
        turn.requestFrame = null;
        await this.observe?.(frame, false);
        if (this.turn !== turn) return;
        turn.invoke = this.bind?.(frame);
        mission.observe(frame, turn.requestVersion ?? this.screen.version);
      }
      const result = await mission.run(call.args, {
        resolve: (steps) => ({
          steps: checkPlan(modelSteps(steps, this, turn.invoke)),
        }),
        compare: (steps) => turn.invoke?.forComparison?.(steps) ?? steps,
        act: (steps) => (this.bind ? turn.invoke(steps) : this.act(steps)),
      });
      if (this.turn !== turn) return;
      const results = [
        {
          id: call.id,
          name: "desktop",
          response: { output: result.feedback || "Mission ended." },
        },
      ];
      const shot = result.done
        ? {}
        : await this.missionScreen(turn, result.verify);
      if (this.turn !== turn) return;
      if (turn.early) results.push(...turn.early.splice(0));
      if (shot.hint) results.at(-1).response.output += "\n" + shot.hint;
      turn.pending = null;
      turn.reply = "";
      turn.written = undefined;
      turn.splits = undefined;
      for (const message of this.wire.results(results, shot.data, result.done))
        this.send(message);
      if (result.done) {
        turn.controller.abort();
        this.turn = null;
        clearTimeout(this.timer);
        this.done(result.answer);
        this.renewIfIdle();
      } else this.deadline(turn);
    } catch (error) {
      if (this.turn === turn) throw error;
    }
  }
  // Live can send the next call while the last one still runs. It chose that
  // from an old picture, so it never runs. The answer goes out with the result
  // and the picture of the call before it.
  tooEarly(turn, calls) {
    for (const { id, name } of calls) {
      if (name !== "desktop" || typeof id !== "string" || !id)
        throw Error("Invalid Gemini Live tool call.");
      if (this.seen.has(id)) continue;
      this.seen.add(id);
      turn.pending.add(id);
      turn.rounds++;
      (turn.early ??= []).push({
        id,
        name,
        response: {
          output:
            "Nothing ran in this call, because the call before it wasn’t finished. Look at the new picture and call again if it’s still needed. One call at a time.",
        },
      });
    }
  }
  barge() {
    if (!this.turn) return;
    this.turn.controller.abort();
    this.turn = null;
    clearTimeout(this.timer);
    this.cancel();
    this.done("Listening…");
  }
  interrupt() {
    this.turn?.controller.abort();
    this.cancel();
    if (this.turn || this.speaking) {
      this.turn = null;
      this.speaking = false;
      this.handle = null;
      this.disconnect();
      if (this.streaming) this.connect().catch((e) => this.fail(e.message));
    }
  }
  disconnect({ keepDeadline = false } = {}) {
    clearTimeout(this.timeout);
    if (!keepDeadline) clearTimeout(this.timer);
    this.screen?.close();
    this.screen = null;
    this.ready = false;
    this.connection = null;
    const ws = this.ws;
    this.ws = null;
    ws?.close();
    this.finishConnect?.();
    this.finishConnect = null;
  }
  close() {
    this.turn?.controller.abort();
    this.closed = true;
    this.turn = null;
    this.disconnect();
    this.handle = null;
  }
  fail(message) {
    if (this.closed) return;
    this.close();
    this.error(message);
  }
}
module.exports = { Gemini };
