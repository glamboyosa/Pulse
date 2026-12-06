/** Where the dashboard walkthrough keeps the owner's place on this device. */
export const walkthroughCookie = (userId: string) =>
  `pulse-walkthrough-${userId}`
