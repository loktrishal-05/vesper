const test = require("node:test");
const assert = require("node:assert/strict");
const {
  memoryCommand,
  memoryContext,
  manageMemory,
  recordExchange,
} = require("../app/memory");

const storage = {
  isEncryptionAvailable: () => true,
  encryptString: (text) => Buffer.from(text),
  decryptString: (bytes) => bytes.toString(),
};

test("typed history is opt-in, bounded, searchable and isolated after restart", () => {
  let config = {};
  const write = (next) => {
    config = JSON.parse(JSON.stringify(next));
  };
  const run = (text, scope = "A") =>
    manageMemory(text, scope, config, storage, write);
  const record = (text, answer = "Saved") =>
    recordExchange(text, answer, "A", config, storage, write);
  assert.ok(memoryCommand("/history on"));
  record("Before consent");
  assert.deepEqual(config, {});
  run("/history on");
  for (let i = 0; i < 50; i++) record(`Test ${i}`);
  record("Project Aurora", "Milestone two");
  assert.doesNotMatch(JSON.stringify(config), /Aurora/);
  assert.match(run("/history find aurora"), /Milestone two/);
  assert.doesNotMatch(run("/history find Test 0"), /Saved/);
  assert.doesNotMatch(run("/history", "B"), /Aurora/);
  assert.equal(memoryContext("B", config, storage), "");
  assert.match(memoryContext("A", config, storage), /Aurora/);
  assert.doesNotMatch(memoryContext("A", config, storage), /Test 25/);
  run("/history off");
  record("Ignored");
  assert.equal(memoryContext("A", config, storage), "");
  assert.doesNotMatch(run("/history"), /Ignored/);
  run("/history clear");
  assert.doesNotMatch(run("/history"), /Aurora/);
  run("/history on");
  record("Example");
  run("/forget everywhere");
  assert.deepEqual(config, {});
});

test("an unreadable note never leaks into provider errors or a replacement save", () => {
  let config;
  manageMemory("/remember Aurora", "A", {}, storage, (next) => {
    config = next;
  });
  const damaged = { ...storage, decryptString: () => "private data" };
  assert.throws(() => memoryContext("A", config, damaged), {
    message:
      "Couldn’t access saved notes. Check secure storage and disk space.",
  });
  assert.throws(() =>
    manageMemory("/remember new", "A", config, damaged, assert.fail),
  );
  manageMemory("/forget all", "A", config, damaged, (next) =>
    assert.deepEqual(next, {}),
  );
});

test("memory survives restart, stays with its destination and supports deletion", () => {
  let config = { preferences: "Be brief" };
  const run = (text, scope = "A") =>
    manageMemory(text, scope, config, storage, (next) => {
      config = JSON.parse(JSON.stringify(next));
    });
  assert.equal(memoryCommand("type /remember example"), false);
  assert.equal(memoryCommand(" /REMEMBER: example"), true);
  run("/remember My project is Aurora");
  run("/remember Use metric units");
  run("/remember Use metric units");
  assert.doesNotMatch(JSON.stringify(config), /Aurora/);
  assert.match(memoryContext("A", config, storage), /Aurora/);
  assert.equal(memoryContext("B", config, storage), "");
  run("/remember Private project", "B");
  assert.match(run("/memory"), /2\. Use metric units/);
  assert.doesNotMatch(run("/memory"), /3\.|Private project/);
  run("/forget 1");
  assert.doesNotMatch(run("/memory"), /Aurora/);
  run("/forget all");
  assert.equal(memoryContext("A", config, storage), "");
  assert.match(memoryContext("B", config, storage), /Private project/);
  run("/forget everywhere");
  assert.deepEqual(config, { preferences: "Be brief" });
});

test("no plaintext fallback, lost notes or success on invalid input or failed storage", () => {
  for (const unavailable of [
    { isEncryptionAvailable: () => false },
    { ...storage, getSelectedStorageBackend: () => "basic_text" },
  ]) {
    assert.throws(() =>
      manageMemory("/remember private", "A", {}, unavailable, assert.fail),
    );
  }
  for (const text of [
    "/remember",
    "/remember " + "x".repeat(401),
    "/forget 4",
    "/memory clear",
  ]) {
    assert.ok(memoryCommand(text));
    manageMemory(text, "A", {}, storage, assert.fail);
  }
  assert.throws(
    () =>
      manageMemory("/remember private", "A", {}, storage, () => {
        throw Error("full disk");
      }),
    /full disk/,
  );
});
