// Explicitly opt in to one provider. No app profile, microphone, real screen,
// clipboard or input driver. The fixture is the server setup color chart.
const { mkdtempSync, rmSync } = require("node:fs");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const { testPicture } = require("../app/connections");
const { Subscription } = require("../app/codex");
const { Antigravity } = require("../app/antigravity");
const { CustomGateway } = require("../app/vercel");
const { defaults, takeProviderEnvironment } = require("../app/providers");
const { normalizeBaseUrl } = require("../app/gateway-url");

async function probe(Client, options, key = "") {
  const start = performance.now();
  const result = Promise.withResolvers();
  let frames = 0,
    verified = false,
    inputRequested = false,
    first;
  const timeout = setTimeout(() => result.reject(Error("Timeout")), 90000);
  let client;
  try {
    client = new Client(key, {
      ...options,
      agentMode: "mission",
      preferences: "",
      arm() {},
      cancel() {},
      status() {},
      frame: async (_background, _working, fresh) => {
        if (++frames > 4) throw Error("Too many observations");
        if (frames > 1) first ??= performance.now() - start;
        if (fresh && frames > 1) verified = true;
        return testPicture;
      },
      act() {
        inputRequested = true;
        throw Error("Read only");
      },
      error: () => result.reject(Error("Provider error")),
      done: result.resolve,
    });
    client
      .ask(
        "Inspect the two colors in this image. Do not send input. Use the Mission completion protocol. Set the final reply to exactly the two English color names, left to right, separated by a space.",
      )
      .catch(result.reject);
    const answer = await result.promise;
    if (inputRequested || !verified || !/^red blue[.!]?$/i.test(answer.trim()))
      throw Error("Verification failed");
    return {
      passed: true,
      frames,
      firstCheckMs: Math.round(first),
      totalMs: Math.round(performance.now() - start),
    };
  } finally {
    clearTimeout(timeout);
    client?.close();
  }
}

async function main() {
  const [, , consent, provider, model] = process.argv;
  if (consent !== "--live" || !["codex", "agy", "custom"].includes(provider))
    throw Error(
      "Usage: node scripts/check-mission.js --live codex|agy|custom [model]",
    );
  const env = takeProviderEnvironment(process.env);
  const folder = mkdtempSync(join(tmpdir(), "opensky-mission-"));
  try {
    if (provider === "custom") {
      if (!model || !env.OPENSKY_CUSTOM_BASE_URL)
        throw Error("Missing configuration");
      const baseUrl = normalizeBaseUrl(env.OPENSKY_CUSTOM_BASE_URL);
      return await probe(
        CustomGateway,
        { model, baseUrl },
        env.OPENSKY_CUSTOM_API_KEY,
      );
    }
    return await (provider === "codex"
      ? probe(Subscription, { model })
      : probe(Antigravity, { folder, model: model || defaults.antigravity }));
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  }
}

if (require.main === module)
  main().then(
    (result) => console.log(JSON.stringify(result)),
    () => {
      console.error(
        "Mission check failed. Check the connection, quota and model. Usage: node scripts/check-mission.js --live codex|agy|custom [model]",
      );
      process.exitCode = 1;
    },
  );
module.exports = { probe };
