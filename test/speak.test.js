const test = require("node:test");
const assert = require("node:assert/strict");
const { Speaker, speakable, pickVoice } = require("../app/speak");

const voice = (lang, localService = true) => ({ lang, localService });

test("answers are read without their formatting or long addresses", () => {
  assert.equal(
    speakable("## Two\n- **Bold** one\n- See https://example.com/a?b=c."),
    "Two\nBold one\nSee example.com",
  );
});
test("only a voice on this computer is used, in the right language if possible", () => {
  const cloud = voice("en-US", false);
  const de = voice("de-DE");
  const uk = voice("en-GB");
  assert.equal(pickVoice([cloud, de, uk], "en-US"), uk);
  assert.equal(pickVoice([cloud, de], "en-US"), de);
  assert.equal(pickVoice([cloud], "en-US"), undefined);
});
test("talking lasts until the room is quiet, and an old answer can't end a new one", async () => {
  const spoken = [];
  let cancelled = 0;
  const synth = {
    getVoices: () => [voice("en-US")],
    speak: (u) => spoken.push(u),
    cancel: () => cancelled++,
  };
  class Utterance {
    constructor(text) {
      this.text = text;
    }
  }
  const speaker = new Speaker(synth, Utterance, 5);
  speaker.say("One", "en-US");
  speaker.say("Two", "en-US");
  assert.equal(cancelled, 1);
  spoken[0].onerror();
  await new Promise((done) => setTimeout(done, 15));
  assert.equal(speaker.talking, true);
  spoken[1].onend();
  assert.equal(speaker.talking, true);
  await new Promise((done) => setTimeout(done, 15));
  assert.equal(speaker.talking, false);
  speaker.say("Three", "en-US");
  speaker.stop();
  assert.equal(speaker.talking, false);
  new Speaker(undefined, undefined).say("Silent", "en-US");
});
