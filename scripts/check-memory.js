// Run with `node scripts/check-memory.js`. Two separate Electron processes
// share a disposable profile. No provider, desktop capture or input is used.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { tmpdir } = require("node:os");
const { spawnSync } = require("node:child_process");
const {
  manageMemory,
  memoryContext,
  recordExchange,
} = require("../app/memory");

if (!process.versions.electron) {
  const dir = fs.mkdtempSync(path.join(tmpdir(), "opensky-memory-"));
  try {
    for (const stage of ["save", "read"]) {
      const env = { ...process.env };
      delete env.ELECTRON_RUN_AS_NODE;
      require("../app/providers").takeProviderEnvironment(env);
      const result = spawnSync(require("electron"), [__filename, dir, stage], {
        env,
        stdio: "inherit",
        timeout: 30000,
      });
      if (result.error) throw result.error;
      assert.equal(result.status, 0);
    }
    console.log(
      "Encrypted notes survived restart, stayed scoped and were removed.",
    );
  } finally {
    fs.rmSync(dir, {
      recursive: true,
      force: true,
      maxRetries: 8,
      retryDelay: 150,
    });
  }
} else {
  const { app, safeStorage } = require("electron");
  const dir = process.argv[2];
  app.setPath("userData", dir);
  const file = path.join(dir, "fixture.json");
  const write = (data) => fs.writeFileSync(file, JSON.stringify(data));
  app
    .whenReady()
    .then(() => {
      if (process.argv[3] === "save") {
        manageMemory("/remember Aurora", "sample", {}, safeStorage, write);
        const config = JSON.parse(fs.readFileSync(file, "utf8"));
        const [cipher] = Object.values(config.memories);
        assert.ok(!Buffer.from(cipher, "base64").includes("Aurora"));
        manageMemory("/history on", "sample", config, safeStorage, write);
        recordExchange(
          "Test question",
          "Local answer",
          "sample",
          JSON.parse(fs.readFileSync(file, "utf8")),
          safeStorage,
          write,
        );
      } else {
        const config = JSON.parse(fs.readFileSync(file, "utf8"));
        const context = memoryContext("sample", config, safeStorage);
        assert.match(context, /Aurora/);
        assert.match(context, /Test question/);
        assert.doesNotMatch(context, /Local answer/);
        assert.match(
          manageMemory("/history", "sample", config, safeStorage, write),
          /Local answer/,
        );
        assert.equal(memoryContext("other", config, safeStorage), "");
        manageMemory(
          "/forget everywhere",
          "sample",
          config,
          safeStorage,
          write,
        );
        assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), {});
      }
      setImmediate(() => app.exit(0));
    })
    .catch(() => {
      console.error("Secure storage check failed.");
      app.exit(1);
    });
}
