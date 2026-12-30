// Reads answers aloud with a voice that is already on this computer. A voice
// that needs a server is never used, so the words stay here.
function speakable(text) {
  return text
    .replace(/https:\/\/([^\s/<>"”)\]]+)[^\s<>"”)\]]*/g, "$1")
    .replace(/^\s*(?:#{1,6}|[-*•])\s+/gm, "")
    .replace(/\*\*|`/g, "")
    .trim();
}
function pickVoice(voices, lang) {
  const local = voices.filter((v) => v.localService);
  const code = (tag) => tag.toLowerCase().split(/[-_]/)[0];
  return (
    local.find((v) => v.lang.toLowerCase() === lang.toLowerCase()) ||
    local.find((v) => code(v.lang) === code(lang)) ||
    local.find((v) => v.default) ||
    local[0]
  );
}
class Speaker {
  constructor(synth, Utterance, tail = 300) {
    Object.assign(this, { synth, Utterance, tail, talking: false });
    // The list of voices loads the first time somebody asks for it.
    synth?.getVoices();
  }
  say(text, lang) {
    this.stop();
    const words = speakable(text);
    const voice = this.synth && pickVoice(this.synth.getVoices(), lang);
    if (!words || !voice) return;
    const said = (this.said = new this.Utterance(words));
    said.voice = voice;
    said.lang = voice.lang;
    this.talking = true;
    said.onend = said.onerror = () => {
      if (this.said !== said) return;
      // The room and the speakers take a moment to go quiet.
      this.timer = setTimeout(() => (this.talking = false), this.tail);
    };
    this.synth.speak(said);
  }
  stop() {
    clearTimeout(this.timer);
    if (this.said) this.synth.cancel();
    this.said = null;
    this.talking = false;
  }
}
if (typeof module !== "undefined")
  module.exports = { Speaker, speakable, pickVoice };
