const SUPPORT = 'support@pulseapp.click'
const SUBJECT = 'Pulse partner'

// The subject must keep the word "partner": it is what turns the email into
// a one-click approval request.
export const PARTNER_MAILTO = `mailto:${SUPPORT}?subject=${encodeURIComponent(SUBJECT)}`

// For visitors without a mail app set up, where mailto links do nothing.
export const PARTNER_GMAIL = `https://mail.google.com/mail/?view=cm&fs=1&to=${SUPPORT}&su=${encodeURIComponent(SUBJECT)}`
