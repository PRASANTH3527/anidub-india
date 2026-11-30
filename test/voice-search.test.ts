import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractSpeechTranscript,
  getSpeechRecognitionConstructor,
  isVoiceSearchSupported,
  mapVoiceSearchError,
  normalizeVoiceTranscript,
  resolveSpeechRecognitionLang,
} from '../src/utils/voiceSearch';

test('getSpeechRecognitionConstructor detects standard and webkit constructors', () => {
  class FakeStd {}
  class FakeWebkit {}

  assert.equal(getSpeechRecognitionConstructor({ SpeechRecognition: FakeStd }), FakeStd);
  assert.equal(getSpeechRecognitionConstructor({ webkitSpeechRecognition: FakeWebkit }), FakeWebkit);
  assert.equal(
    getSpeechRecognitionConstructor({
      SpeechRecognition: FakeStd,
      webkitSpeechRecognition: FakeWebkit,
    }),
    FakeStd
  );
  assert.equal(getSpeechRecognitionConstructor({}), null);
  assert.equal(getSpeechRecognitionConstructor(null), null);

  assert.equal(isVoiceSearchSupported({ webkitSpeechRecognition: FakeWebkit }), true);
  assert.equal(isVoiceSearchSupported({}), false);
});

test('resolveSpeechRecognitionLang maps Indian UI locales and preserves explicit BCP-47 tags', () => {
  assert.equal(resolveSpeechRecognitionLang('en'), 'en-IN');
  assert.equal(resolveSpeechRecognitionLang('ta'), 'ta-IN');
  assert.equal(resolveSpeechRecognitionLang('hi'), 'hi-IN');
  assert.equal(resolveSpeechRecognitionLang('te'), 'te-IN');
  assert.equal(resolveSpeechRecognitionLang('ml'), 'ml-IN');
  assert.equal(resolveSpeechRecognitionLang('bn'), 'bn-IN');
  assert.equal(resolveSpeechRecognitionLang('kn'), 'kn-IN');
  assert.equal(resolveSpeechRecognitionLang('ja-JP'), 'ja-JP');
  assert.equal(resolveSpeechRecognitionLang('en-US'), 'en-US');
  assert.equal(resolveSpeechRecognitionLang(''), 'en-IN');
  assert.equal(resolveSpeechRecognitionLang(undefined), 'en-IN');
});

test('normalizeVoiceTranscript strips trailing punctuation while preserving anime title punctuation', () => {
  assert.equal(normalizeVoiceTranscript('  Solo   Leveling.  '), 'Solo Leveling');
  assert.equal(normalizeVoiceTranscript('Demon Slayer?!'), 'Demon Slayer');
  assert.equal(normalizeVoiceTranscript('नारुतो।'), 'नारुतो');
  assert.equal(normalizeVoiceTranscript('Re:Zero.'), 'Re:Zero');
  assert.equal(normalizeVoiceTranscript('Dr. Stone.'), 'Dr. Stone');
  assert.equal(normalizeVoiceTranscript('Fate/stay night!'), 'Fate/stay night');
  assert.equal(normalizeVoiceTranscript('   '), '');
});

test('extractSpeechTranscript merges interim and final speech recognition results cleanly', () => {
  const interimOnly = extractSpeechTranscript({
    length: 1,
    0: {
      isFinal: false,
      length: 1,
      0: { transcript: '  Jujutsu ' },
    },
  });
  assert.equal(interimOnly.cleaned, 'Jujutsu');
  assert.equal(interimOnly.interimTranscript, 'Jujutsu');
  assert.equal(interimOnly.finalTranscript, '');
  assert.equal(interimOnly.isFinal, false);

  const mixed = extractSpeechTranscript({
    length: 2,
    0: {
      isFinal: true,
      length: 1,
      0: { transcript: 'Jujutsu' },
    },
    1: {
      isFinal: false,
      length: 1,
      0: { transcript: 'Kaisen.' },
    },
  });
  assert.equal(mixed.cleaned, 'Jujutsu Kaisen');
  assert.equal(mixed.finalTranscript, 'Jujutsu');
  assert.equal(mixed.interimTranscript, 'Kaisen');
  assert.equal(mixed.isFinal, false);

  const allFinal = extractSpeechTranscript({
    length: 2,
    0: {
      isFinal: true,
      length: 1,
      0: { transcript: 'Solo' },
    },
    1: {
      isFinal: true,
      length: 1,
      0: { transcript: 'Leveling.' },
    },
  });
  assert.equal(allFinal.cleaned, 'Solo Leveling');
  assert.equal(allFinal.finalTranscript, 'Solo Leveling');
  assert.equal(allFinal.interimTranscript, '');
  assert.equal(allFinal.isFinal, true);
});

test('mapVoiceSearchError maps permission, no-speech, audio-capture, network, and aborted codes', () => {
  const denied = mapVoiceSearchError('not-allowed');
  assert.equal(denied.isPermissionDenied, true);
  assert.equal(denied.isSilent, false);
  assert.match(denied.message, /permission/i);

  const serviceDenied = mapVoiceSearchError('service-not-allowed');
  assert.equal(serviceDenied.isPermissionDenied, true);

  const noSpeech = mapVoiceSearchError('no-speech');
  assert.equal(noSpeech.isPermissionDenied, false);
  assert.match(noSpeech.message, /No speech/i);

  const audioCapture = mapVoiceSearchError('audio-capture');
  assert.equal(audioCapture.isPermissionDenied, false);
  assert.match(audioCapture.message, /microphone/i);

  const aborted = mapVoiceSearchError('aborted');
  assert.equal(aborted.isSilent, true);
  assert.equal(aborted.message, '');
});
