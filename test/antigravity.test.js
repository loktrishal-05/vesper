const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const { join } = require("node:path");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const {
  Antigravity,
  Server,
  readReply,
  command,
} = require("../app/antigravity");

const turn = () => new Promise((resolve) => setTimeout(resolve, 20));

// A stand-in for agy. `answer` gets each prompt after the startup check.
function setup(t, answer, options = {}) {
  const folder = fs.mkdtempSync(join(os.tmpdir(), "opensky-agy-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const bin = join(folder, process.platform === "win32" ? "agy.exe" : "agy");
  fs.writeFileSync(bin, "");
  const names = ["PATH", "LOCALAPPDATA", "GEMINI_API_KEY"];
  const before = names.map((name) => process.env[name]);
  process.env.PATH = folder;
  process.env.LOCALAPPDATA = folder;
  process.env.GEMINI_API_KEY = "synthetic";
  t.after(() =>
    names.forEach((name, i) => {
      if (before[i] === undefined) delete process.env[name];
      else process.env[name] = before[i];
    }),
  );
  const log = {
    prompts: [],
    sent: [],
    acts: [],
    done: [],
    errors: [],
    starts: 0,
  };
  const launch = (file, args, { env, cwd }) => {
    Object.assign(log, { args, env });
    const child = new EventEmitter();
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.kill = () => (log.killed = true);
    const send = (msg) => child.stdout.write(JSON.stringify(msg) + "\n");
    const update = (value) =>
      send({ method: "session/update", params: { update: value } });
    child.stdin.on("data", async (data) => {
      for (const line of String(data).trim().split("\n")) {
        const { id, method, params } = JSON.parse(line);
        log.sent.push(method);
        if (method === "session/new" && options.configOptions) {
          send({
            id,
            result: { sessionId: "s1", configOptions: options.configOptions },
          });
          continue;
        }
        if (method === "session/set_config_option") log.config = params;
        if (method !== "session/prompt") {
          if (id) send({ id, result: { sessionId: "s1" } });
          continue;
        }
        const code = /"answer":"([0-9a-f]{16})"/.exec(
          fs.readFileSync(
            join(cwd, ".agents/agents/opensky-desktop/agent.md"),
            "utf8",
          ),
        )[1];
        const start = params.prompt[0].text === "startup code";
        if (start) log.starts++;
        else log.prompts.push(params.prompt);
        const text = start
          ? options.start
            ? options.start(update, code)
            : JSON.stringify({ answer: code })
          : await answer(update);
        update({
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text },
        });
        send({
          id,
          result: {
            stopReason:
              (start ? options.startStop : options.stopReason) ?? "end_turn",
            usage: { inputTokens: options.tokens ?? 1800 },
          },
        });
      }
    });
    return child;
  };
  class Fake extends Server {
    constructor(place, model) {
      super(place, model, launch);
    }
  }
  let frames = 0;
  const server = options.checked && new Fake(folder, "gemini-helium-low");
  if (server) t.after(() => server.close());
  const bot = new Antigravity(
    null,
    {
      folder,
      server: server || undefined,
      model: "gemini-helium-low",
      preferences: "Be brief.",
      arm() {},
      cancel() {},
      status() {},
      frame: async () => "data:image/jpeg;base64,frame" + ++frames,
      act: async (steps) => void log.acts.push(steps),
      error: (text) => log.errors.push(text),
      done: (text) => log.done.push(text),
    },
    undefined,
    Fake,
  );
  t.after(() => bot.close());
  return { bot, log, server };
}
const scroll = { action: "scroll", effect: "none", dy: 600 };
const steps = (...list) => JSON.stringify({ steps: list });

test("the connection reuses the checked server and configures low effort before the probe", async (t) => {
  const { bot, log, server } = setup(t, () => '{"answer":"Done"}', {
    checked: true,
    configOptions: [{ id: "thought_level" }],
  });
  assert.equal(bot.server, server);
  await bot.ask("Check the total");
  assert.equal(log.starts, 1);
  assert.deepEqual(log.config, {
    sessionId: "s1",
    configId: "thought_level",
    value: "low",
  });
  assert(
    log.sent.indexOf("session/set_config_option") <
      log.sent.indexOf("session/prompt"),
  );
  assert.deepEqual(log.done, ["Done"]);
});

test("malformed Antigravity replies get one text-only correction before any input", async (t) => {
  const replies = [
    "Sure: " + steps(scroll),
    steps(scroll),
    '{"answer":"Done"}',
  ];
  const { bot, log } = setup(t, () => replies.shift());
  await bot.ask("Scroll to the total");
  assert.deepEqual(log.errors, []);
  assert.deepEqual(log.acts, [[scroll]]);
  assert.deepEqual(log.done, ["Done"]);
  assert.equal(log.prompts[1].length, 1);
  assert.match(log.prompts[1][0].text, /No input.*Scroll to the total/s);
});

test("a truncated turn never runs even a complete-looking plan", async (t) => {
  const { bot, log } = setup(t, () => steps(scroll), {
    stopReason: "max_tokens",
  });
  await bot.ask("Go down");
  assert.equal(log.prompts.length, 1);
  assert.deepEqual(log.acts, []);
  assert.match(log.errors[0], /output limit/);
});

test("Antigravity acts through the shared checks and sends only what is new", async (t) => {
  const replies = [
    steps(scroll),
    steps({ action: "press", effect: "none", text: "f5" }),
    steps({ action: "press", effect: "none", text: "primary+r" }),
    JSON.stringify({ answer: "Finished" }),
  ];
  const { bot, log } = setup(t, () => replies.shift());
  await bot.ask("Go down, then refresh");
  assert.deepEqual(log.errors, []);
  assert.deepEqual(log.done, ["Finished"]);
  assert.deepEqual(log.acts, [
    [scroll],
    [{ action: "press", effect: "none", text: "primary+r" }],
  ]);
  const [first, second, correction] = log.prompts;
  assert.match(first[0].text, /How desktop works/);
  assert.match(first[1].text, /Be brief\./);
  assert.deepEqual(first.at(-1), {
    type: "image",
    mimeType: "image/jpeg",
    data: "frame1",
  });
  assert.deepEqual(
    second.map((b) => b.text ?? b.data),
    [
      "Current request: Go down, then refresh",
      "Executed",
      "Updated screen after your actions.",
      "frame2",
    ],
  );
  assert.equal(correction.length, 2);
  assert.match(correction[1].text, /Nothing ran in your last call/);
  assert.deepEqual(log.args, [
    "acp",
    "--sandbox",
    "--agent",
    "opensky-desktop",
  ]);
  assert(!Object.keys(log.env).some((name) => /API_KEY/i.test(name)));
});

for (const [name, options] of [
  ["another agent answers", { start: () => "I don't know a startup code." }],
  ["the prompt is as large as agy's own", { tokens: 18000 }],
  [
    "it reads the code with a tool",
    {
      start: (update, code) => {
        update({ sessionUpdate: "tool_call", name: "read_file" });
        return code;
      },
    },
  ],
])
  test("Antigravity gets no request or picture if " + name, async (t) => {
    const { bot, log } = setup(t, assert.fail, options);
    await bot.ask("Go down");
    assert.deepEqual(log.prompts, []);
    assert.deepEqual(log.acts, []);
    assert.match(log.errors[0], /didn’t start safely/);
    assert(log.killed);
  });

test("Antigravity is stopped if it reaches for a tool of its own", async (t) => {
  const { bot, log } = setup(t, (update) => {
    update({ sessionUpdate: "tool_call", name: "run_command" });
    return steps(scroll);
  });
  await bot.ask("Go down");
  assert.deepEqual(log.acts, []);
  assert.match(log.errors[0], /didn’t start safely/);
  assert(log.killed);
});

test("Stop cancels the Antigravity reply and nothing runs", async (t) => {
  let finish;
  const { bot, log } = setup(
    t,
    () => new Promise((resolve) => (finish = resolve)),
  );
  const asked = bot.ask("Go down");
  while (!finish) await turn();
  bot.interrupt();
  await turn();
  assert(log.sent.includes("session/cancel"));
  finish(steps(scroll));
  await asked;
  assert.deepEqual(log.acts, []);
  assert.deepEqual(log.errors, []);
});

test("only a complete reply in the agreed shape can become steps", () => {
  assert.equal(readReply('{"answer":"Hi"}').content, "Hi");
  assert(readReply("```json\n" + steps(scroll) + "\n```", "1").tool_calls);
  for (const text of [
    "Hello",
    "Sure: " + steps(scroll),
    "[]",
    "null",
    '{"steps":[],"answer":"x"}',
    '{"a":1}',
    "```json\n" + steps(scroll),
    '{"answer":"  "}',
  ])
    assert.throws(() => readReply(text), /unreadable reply/);
});

test("Antigravity Mission accepts a structured claim and verifies it", async (t) => {
  const claim = JSON.stringify({
    steps: [],
    mission: {
      status: "done",
      doneWhen: ["The report is visible"],
      evidence: "The report title is visible",
      reply: "The report is visible.",
    },
  });
  const { bot, log } = setup(t, () => claim);
  bot.agentMode = "mission";
  await bot.ask("Check the report");
  assert.deepEqual(log.errors, []);
  assert.deepEqual(log.acts, []);
  assert.deepEqual(log.done, ["The report is visible."]);
  assert.match(JSON.stringify(log.prompts[0]), /MISSION MODE/);
  assert.match(JSON.stringify(log.prompts[1]), /not accepted yet.*frame2/);
});

test("a missing Antigravity CLI says how to add it", () => {
  assert.throws(() => command({ PATH: "" }, () => false), /agy login/);
});

test("a click after another action is planned again before anything is sent", async (t) => {
  const click = { action: "click", effect: "none", x: 400, y: 100 };
  const type = { action: "type", effect: "none", text: "Ada" };
  const tab = { action: "press", effect: "none", text: "tab" };
  const replies = [
    steps(click, type, { ...click, y: 200 }),
    steps(click, type, tab, type),
    JSON.stringify({ answer: "Finished" }),
  ];
  const { bot, log } = setup(t, () => replies.shift());
  bot.bind = () => bot.act;
  await bot.ask("Fill in the form");
  assert.deepEqual(log.errors, []);
  assert.deepEqual(log.acts, [[click, type, tab, type]]);
  assert.match(
    log.prompts[1][1].text,
    /Nothing ran.*only as the first action/s,
  );
});
