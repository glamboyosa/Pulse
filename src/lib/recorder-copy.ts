// What a customer reads in the recorder. The website widget picks the
// language from the host page (its <html lang>, or the snippet's data-lang);
// everywhere else it is English. German uses "Sie", as German menus do.

export const RECORDER_LANGUAGES = ['en', 'de'] as const
export type RecorderLanguage = (typeof RECORDER_LANGUAGES)[number]

/** A supported language from a code like "de-DE", or English. */
export const recorderLanguage = (code: unknown): RecorderLanguage => {
  const base =
    typeof code === 'string' ? code.toLowerCase().split(/[-_]/)[0] : ''
  return RECORDER_LANGUAGES.find((language) => language === base) ?? 'en'
}

const en = {
  defaultHeading: 'How are we doing?',
  stillChecking:
    'One moment, we’re checking you’re not a bot. Try sending again in a few seconds.',
  checkFailed:
    'We couldn’t run the check that stops bots. If you use an ad or tracker blocker, allow this page, then try again.',
  tryCheckAgain: 'Try the check again',
  cantRecord: "This browser can't record audio, so type your feedback instead.",
  couldntStart: "Recording couldn't start here, so type your feedback instead.",
  tooMany:
    'Lots of feedback from this connection just now. Please try again in a few minutes.',
  textNotSent: "Your feedback didn't send. Please try again.",
  recordingNotSent: "Your recording didn't send. Please try again.",
  offline: "Your recording didn't send. Check your connection and try again.",
  thanks: 'Thank you!',
  onItsWay: 'Your feedback is on its way. Thanks for taking the time.',
  googleReview: 'Leave a Google review too',
  notAcceptingTitle: 'Not taking feedback right now',
  notAcceptingBody:
    "This business isn't collecting voice feedback at the moment. Please let a member of staff know.",
  nameLabel: 'Your name (optional)',
  namePlaceholder: 'Leave blank to stay anonymous',
  contactLabel: 'Want a reply? Your email (optional)',
  contactHint:
    "Only used for the team's reply. They won't see your address unless you write back.",
  offerLabel: 'For your feedback, good or bad',
  typedLabel: 'Your feedback',
  typedPlaceholder: 'What went well, and what could be better?',
  typedHint: 'At least 3 characters, up to 2,000.',
  send: 'SEND FEEDBACK',
  sendingButton: 'SENDING…',
  sending: 'Sending…',
  listenBack: 'Listen back before you send',
  yourRecording: 'Your recording',
  recordAgain: 'Record again',
  startRecording: 'Start recording',
  stopRecording: 'Stop recording',
  retryRecording: 'Try recording again',
  allowMicrophone: 'Allow the microphone to start',
  tapToRecord: 'Tap to record',
  limits: (minutes: number) =>
    `Up to ${minutes} minutes. No app or account needed.`,
  recordingHint: (limit: string) => `Recording… stops on its own at ${limit}`,
  holdCloser: 'Hold the phone closer.',
  recordingStarted: (limit: string) =>
    `Recording. It stops on its own at ${limit}.`,
  secondsLeft: '30 seconds left.',
  recorded: (length: string) => `Recorded ${length}.`,
  blockedTitle: 'Microphone is blocked',
  blockedBody:
    'Allow microphone access for this site in your browser settings and try again, or type your feedback instead.',
  switchToVoice: 'Record a voice note instead',
  switchToTyping: 'Prefer to type?',
  privacyNote:
    'Your feedback goes only to this business, and is processed by AI.',
  privacy: 'Privacy',
  /** The footer's privacy link, with a partner's label if it has one. */
  privacyOf: (label: string | null) => (label ? `${label} privacy` : 'Privacy'),
}

export type RecorderCopy = typeof en

const de: RecorderCopy = {
  defaultHeading: 'Wie war es bei uns?',
  stillChecking:
    'Einen Moment, wir prüfen, dass Sie kein Bot sind. Senden Sie in ein paar Sekunden noch einmal.',
  checkFailed:
    'Die Bot-Prüfung konnte nicht ausgeführt werden. Wenn Sie einen Werbe- oder Trackingblocker nutzen, erlauben Sie diese Seite und versuchen Sie es noch einmal.',
  tryCheckAgain: 'Prüfung neu starten',
  cantRecord:
    'Dieser Browser kann kein Audio aufnehmen. Schreiben Sie Ihr Feedback bitte als Text.',
  couldntStart:
    'Die Aufnahme konnte hier nicht starten. Schreiben Sie Ihr Feedback bitte als Text.',
  tooMany:
    'Gerade kam viel Feedback über diese Verbindung. Bitte versuchen Sie es in ein paar Minuten noch einmal.',
  textNotSent:
    'Ihr Feedback wurde nicht gesendet. Bitte versuchen Sie es noch einmal.',
  recordingNotSent:
    'Ihre Aufnahme wurde nicht gesendet. Bitte versuchen Sie es noch einmal.',
  offline:
    'Ihre Aufnahme wurde nicht gesendet. Prüfen Sie Ihre Verbindung und versuchen Sie es noch einmal.',
  thanks: 'Vielen Dank!',
  onItsWay:
    'Ihr Feedback ist unterwegs. Danke, dass Sie sich die Zeit genommen haben.',
  googleReview: 'Auch bei Google bewerten',
  notAcceptingTitle: 'Gerade kein Feedback möglich',
  notAcceptingBody:
    'Dieser Betrieb nimmt im Moment kein Sprachfeedback an. Bitte sagen Sie dem Personal Bescheid.',
  nameLabel: 'Ihr Name (optional)',
  namePlaceholder: 'Leer lassen, um anonym zu bleiben',
  contactLabel: 'Antwort gewünscht? Ihre E-Mail (optional)',
  contactHint:
    'Nur für die Antwort des Teams. Das Team sieht Ihre Adresse erst, wenn Sie zurückschreiben.',
  offerLabel: 'Für Ihr Feedback, ob gut oder schlecht',
  typedLabel: 'Ihr Feedback',
  typedPlaceholder: 'Was war gut, und was könnte besser sein?',
  typedHint: 'Mindestens 3 Zeichen, höchstens 2.000.',
  send: 'FEEDBACK SENDEN',
  sendingButton: 'WIRD GESENDET…',
  sending: 'Wird gesendet…',
  listenBack: 'Vor dem Senden anhören',
  yourRecording: 'Ihre Aufnahme',
  recordAgain: 'Neu aufnehmen',
  startRecording: 'Aufnahme starten',
  stopRecording: 'Aufnahme beenden',
  retryRecording: 'Noch einmal aufnehmen',
  allowMicrophone: 'Erlauben Sie den Mikrofonzugriff, um zu starten',
  tapToRecord: 'Zum Aufnehmen tippen',
  limits: (minutes: number) =>
    `Bis zu ${minutes} Minuten. Keine App, kein Konto nötig.`,
  recordingHint: (limit: string) =>
    `Aufnahme läuft… endet automatisch bei ${limit}`,
  holdCloser: 'Halten Sie das Telefon näher.',
  recordingStarted: (limit: string) =>
    `Aufnahme läuft. Sie endet automatisch bei ${limit}.`,
  secondsLeft: 'Noch 30 Sekunden.',
  recorded: (length: string) => `Aufgenommen: ${length}.`,
  blockedTitle: 'Das Mikrofon ist blockiert',
  blockedBody:
    'Erlauben Sie den Mikrofonzugriff für diese Seite in den Browsereinstellungen und versuchen Sie es noch einmal, oder schreiben Sie Ihr Feedback.',
  switchToVoice: 'Lieber eine Sprachnachricht aufnehmen',
  switchToTyping: 'Lieber schreiben?',
  privacyNote:
    'Ihr Feedback geht nur an diesen Betrieb und wird mit KI verarbeitet.',
  privacy: 'Datenschutz',
  privacyOf: (label: string | null) =>
    label ? `Datenschutz bei ${label}` : 'Datenschutz',
}

export const RECORDER_COPY: Record<RecorderLanguage, RecorderCopy> = { en, de }
