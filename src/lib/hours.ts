/**
 * DEC-042 D5 (설계 2-5): the picture check's clock, in a file with no imports so that status labels
 * and pages can use it without pulling in the database.
 *   PICTURE_HOURS      — older customers read texts late: 48 hours to look at the pictures (was 24)
 *   REMIND_HOURS       — the pictures page not opened after this many hours: a reminder text and a call
 *   UNSEEN_FREE_SCENES — pictures used by the clock and never opened: this many scenes are fixed free
 *                        after the video (not only the places that came out different)
 */
export const PICTURE_HOURS = Number(process.env.PICTURE_HOURS) || 48;
export const REMIND_HOURS = 24;
export const UNSEEN_FREE_SCENES = 3;
/** How the customer reads it: "이틀(48시간)", or "36시간" when PICTURE_HOURS is set to something else. */
export const PICTURE_HOURS_WORD = PICTURE_HOURS === 48 ? "이틀(48시간)" : `${PICTURE_HOURS}시간`;
