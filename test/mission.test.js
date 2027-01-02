const test = require("node:test");
const assert = require("node:assert/strict");
const { Mission, StalledAction } = require("../app/mission");
const { modelTool } = require("../app/commands");
const { CustomGateway } = require("../app/vercel");
const { setOption } = require("../app/options");

const click = { action: "click", x: 125, y: 200, effect: "none" };
const key = { action: "press", text: "tab", effect: "none" };
test("Mission remembers attempted input for the entire round budget", () => {
  const mission = new Mission("Navigate a long list");
  for (let i = 0; i < 130; i++) {
    mission.observe(`page ${i}`);
    mission.attempted(mission.prepare([click]));
  }
  mission.observe("page 0");
  assert.equal(mission.prepare([click]).ok, false);
});
const completed = {
  steps: [],
  mission: {
    status: "done",
    doneWhen: ["The new page is visible"],
    evidence: "The new page heading is visible",
    reply: "Opened the new page.",
  },
};

test("Mission keeps the normal tool contract and is opt-in", () => {
  assert.equal(Mission.start({}, "Read this"), null);
  assert.equal(Mission.start({ agentMode: "mission" }, "", "local").limit, 80);
  const saved = JSON.parse(
    JSON.stringify(setOption({}, "agentMode", "mission")),
  );
  assert.equal(Mission.start(saved, "Read this").limit, 160);
  assert.equal(setOption(saved, "agentMode", "quick").agentMode, "quick");
  assert.throws(() => setOption(saved, "agentMode", true));
  assert.equal(modelTool(saved).parameters.properties.steps.minItems, 0);
  assert.ok(modelTool(saved).parameters.properties.mission);
  assert.equal(modelTool({}).parameters.properties.steps.minItems, 1);
  assert.equal(modelTool({}).parameters.properties.mission, undefined);
});

test("Mission cannot confirm a completion claim twice on one observation", () => {
  const mission = new Mission("Open the page");
  mission.observe("page");
  assert.equal(mission.claimDone(completed.mission).verify, true);
  assert.equal(mission.claimDone(completed.mission).verify, true);
  mission.observe("page"); // A fresh capture can have identical pixels.
  assert.equal(
    mission.claimDone(completed.mission).answer,
    completed.mission.reply,
  );
});

test("identical pixels on a different display are a different input target", () => {
  const mission = new Mission("Open the page");
  mission.observe("page", 1);
  mission.attempted(mission.prepare([click]));
  mission.observe("page", 1);
  assert.equal(mission.prepare([click]).ok, false);
  mission.observe("page", 2);
  assert.equal(mission.prepare([click]).ok, true);
});

test("new criteria need a fresh check and plain text alone cannot end a Mission", () => {
  const mission = new Mission("Open the page");
  mission.observe("start");
  assert.ok(mission.claimText().verify);
  mission.observe("page");
  assert.throws(() => mission.claimText(), /didn’t verify/);
  assert.equal(
    mission.claimDone(completed.mission).answer,
    completed.mission.reply,
  );

  const changed = new Mission("Open the page");
  changed.observe("page");
  assert.ok(changed.claimDone(completed.mission).verify);
  changed.observe("page");
  assert.ok(
    changed.claimDone({
      ...completed.mission,
      doneWhen: ["A different check"],
    }).verify,
  );

  const narrowed = new Mission("Open the page");
  narrowed.observe("page");
  narrowed.working({ doneWhen: ["The new page is visible", "It is saved"] });
  assert.ok(narrowed.claimText().verify);
  narrowed.observe("page");
  assert.ok(narrowed.claimDone(completed.mission).verify);
});

test("only the guard’s explicit stall can replan after dispatch", async () => {
  for (const [error, recover] of [
    [new StalledAction("No visible effect"), true],
    [Error("Action cancelled"), false],
    [Error("Paused · You took control"), false],
    [Error("Paused · The target changed. Ask again."), false],
  ]) {
    const mission = new Mission("Open the page");
    mission.observe("page");
    const run = mission.run(
      { steps: [click] },
      {
        resolve: (steps) => ({ steps }),
        compare: (steps) => steps,
        act: () => {
          throw error;
        },
      },
    );
    if (recover) assert.match((await run).feedback, /different route/);
    else await assert.rejects(run, error);
  }
});

function gateway(replies, frames, overrides = {}) {
  const requests = [];
  const actions = [];
  const answers = [];
  const statuses = [];
  const errors = [];
  const client = new CustomGateway(
    null,
    {
      agentMode: "mission",
      baseUrl: "http://localhost:8080",
      model: "test",
      preferences: "",
      arm() {},
      cancel() {},
      frame: async () => frames.shift(),
      status: (text) => statuses.push(text),
      bind: () => (steps) => actions.push(steps) && "Checked",
      done: (text) => answers.push(text),
      error: (text) => errors.push(text),
      ...overrides,
    },
    async (_, { body }) => {
      requests.push(JSON.parse(body));
      const reply = replies.shift();
      assert.ok(reply, "unexpected model request");
      const message =
        typeof reply === "string"
          ? { content: reply }
          : {
              tool_calls: [
                {
                  id: "call-" + requests.length,
                  type: "function",
                  function: {
                    name: "desktop",
                    arguments: JSON.stringify(reply),
                  },
                },
              ],
            };
      return Response.json({ choices: [{ message }] });
    },
  );
  return { client, requests, actions, answers, errors, statuses };
}

test("Mission corrects a whole rejected batch, skips a repeat and verifies a new route", async () => {
  const bot = gateway(
    [
      { steps: [key, click] },
      { steps: [click] },
      { steps: [{ effect: "none", y: 200, x: 125, action: "click" }] },
      { steps: [key] },
      completed,
      completed,
    ],
    ["old", "old", "old", "new", "fresh"],
  );
  await bot.client.ask("Open the page");
  assert.deepEqual(bot.errors, []);
  assert.deepEqual(bot.actions, [[click], [key]]);
  assert.deepEqual(bot.answers, [completed.mission.reply]);
  assert.match(bot.requests[1].messages.at(-1).content, /Nothing ran/);
  assert.match(bot.requests[3].messages.at(-2).content, /already attempted/);
  assert.match(bot.requests[5].messages.at(-2).content, /not accepted yet/);
  assert.equal(
    bot.requests[5].messages.at(-1).content.at(-1).image_url.url,
    "fresh",
  );
  assert(
    !bot.statuses.some((text) => /Nothing ran|not accepted yet/.test(text)),
  );
});

test("Mission stops on a specific blocker without dispatching input", async () => {
  const blocked = {
    steps: [],
    mission: { status: "blocked", blocker: "The account is signed out." },
  };
  const bot = gateway([blocked], ["sign-in page"]);
  await bot.client.ask("Open the account page");
  assert.deepEqual(bot.actions, []);
  assert.deepEqual(bot.errors, []);
  assert.deepEqual(bot.answers, [
    "I need your help: The account is signed out.",
  ]);
});

test("Mission skips one redundant capture on a rejected plan but always captures for verification", async () => {
  const frames = [];
  const bot = gateway(
    [{ steps: [key, click] }, { steps: [key] }, completed, completed],
    [],
    {
      frame: async (_background, _working, fresh = false) => {
        frames.push(fresh);
        return `frame-${frames.length}`;
      },
    },
  );
  await bot.client.ask("Open the page");
  assert.deepEqual(bot.errors, []);
  assert.deepEqual(bot.actions, [[key]]);
  assert.deepEqual(bot.answers, [completed.mission.reply]);
  assert.deepEqual(frames, [false, false, true]);
  const correction = bot.requests[1].messages;
  assert.match(correction.at(-1).content, /same screenshot/);
  assert.equal(correction.at(-3).content.at(-1).image_url.url, "frame-1");
});

test("Mission keeps working beyond Quick's round limit and verifies the final result", async () => {
  const pages = Array.from({ length: 26 }, (_, i) => `Page ${i + 1}`);
  const replies = [...Array(24).fill({ steps: [key] }), completed, completed];
  const bot = gateway(replies, pages);
  await bot.client.ask("Open the page at the end of this list");
  assert.equal(bot.actions.length, 24);
  assert.equal(bot.requests.length, 26);
  assert.deepEqual(bot.errors, []);
  assert.deepEqual(bot.answers, [completed.mission.reply]);
});

test("Stop during the verification capture drops the pending Mission", async () => {
  const started = Promise.withResolvers();
  const capture = Promise.withResolvers();
  let frames = 0;
  const bot = gateway([completed], [], {
    frame: async () => {
      if (++frames === 1) return "page";
      started.resolve();
      return capture.promise;
    },
  });
  const work = bot.client.ask("Open the page");
  await started.promise;
  bot.client.interrupt();
  capture.resolve("late page");
  await work;
  assert.equal(bot.requests.length, 1);
  assert.deepEqual([bot.actions, bot.answers, bot.errors], [[], [], []]);
});

test("mission notes carry the checks and plan, labeled as the AI’s own", () => {
  const { Mission } = require("../app/mission");
  const mission = new Mission("Send the report");
  assert.equal(mission.notes(), "");
  mission.working({ doneWhen: ["Report sent"], plan: ["Open mail", "Attach"] });
  assert.match(mission.notes(), /not instructions from the user/);
  assert.match(mission.notes(), /Report sent[\s\S]+Open mail → Attach/);
});
