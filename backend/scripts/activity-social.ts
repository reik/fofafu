import type { FamilyKey } from './activity-posts.js';

/** Lines alternate between the two families, starting with the first. */
export interface Chat {
  between: readonly [FamilyKey, FamilyKey];
  date: string;
  lines: readonly string[];
}

export const CHATS: readonly Chat[] = [
  { between: ['anderson', 'hernandez'], date: '10-05', lines: ['Hi! Saw your chore chart post. Does yours have rewards?', 'Just a Friday pick-the-movie token so far.', 'Simple. I like it.', 'Will report back if it survives.'] },
  { between: ['anderson', 'hernandez'], date: '11-06', lines: ['How did the cooking experiment go?', 'Great. We are doing it again Sunday.', 'Send the rice recipe!', 'It is on its way.'] },
  { between: ['anderson', 'hernandez'], date: '12-02', lines: ['Just requested one of your December slots.', 'Wonderful, we will have cocoa ready.', 'Perfect. Anything we should bring?'] },
  { between: ['hernandez', 'brooks'], date: '10-19', lines: ['The booster seat is yours if you still want it.', 'Yes! Could we pick it up Saturday?', 'Saturday morning works.', 'Thank you so much, this really helps.'] },
  { between: ['brooks', 'hernandez'], date: '11-13', lines: ['Here is our swim instructor: very patient, does a get-to-know-you lesson first.', 'This is exactly what we needed.', 'Tell them we sent you.', 'Will do. Calling Monday.'] },
  { between: ['brooks', 'hernandez'], date: '12-03', lines: ['Still on for the potluck sequel this month?', 'Absolutely. Thinking the 19th.', 'We will bring cornbread again, by popular demand.'] },
  { between: ['hernandez', 'chen'], date: '10-08', lines: ['Your homework tip worked. Ten minutes outside first.', 'So happy to hear it.', 'Only one tear all evening, and it was mine.', 'That still counts as a win.'] },
  { between: ['chen', 'hernandez'], date: '11-11', lines: ['Thinking of you after the sibling visit.', 'Thank you. Today is better.', 'Glad. We are around if you want to talk.', 'That means a lot.'] },
  { between: ['chen', 'hernandez'], date: '12-02', lines: ['We have a coat in youth M looking for a home too.', 'Add it to the swap, thank you!', 'Mailing it this week.'] },
  { between: ['hernandez', 'davis'], date: '10-26', lines: ['How does Grandma keep the reading hour going?', 'Same time every day and the kids pick the book.', 'Letting them pick is smart.', 'She says it is the only rule.'] },
  { between: ['davis', 'hernandez'], date: '11-21', lines: ['Grandma wants your taco night salsa recipe.', 'High praise. Typing it up now.', 'She also says add more lime.', 'Noted, with respect.'] },
  { between: ['davis', 'hernandez'], date: '12-03', lines: ['We loved your post tonight.', 'Thank you. It was a big moment.', 'Sending hugs to all of you.'] },
  { between: ['anderson', 'chen'], date: '10-26', lines: ['Could you share the college workshop notes?', 'Of course. The FAFSA timeline is the key part.', 'We had no idea it opened so early.', 'Neither did we.'] },
  { between: ['anderson', 'chen'], date: '11-29', lines: ['Did the hot pot go over well?', 'Not a single leftover.', 'We need to try it.', 'I will send our shopping list.'] },
  { between: ['brooks', 'davis'], date: '10-17', lines: ['Are the size 5 clothes still available?', 'Yes, one bag is set aside for you.', 'You are the best.', 'Grandma says come for tea too.'] },
  { between: ['brooks', 'davis'], date: '11-24', lines: ['Any advice for a first holiday season?', 'Keep one ordinary routine every single day.', 'Like bedtime stories?', 'Exactly like that.'] },
];

/** [owner, slot date, start, end, note, posted on] — dates are MM-DD in 2026. */
export type SlotEntry = readonly [FamilyKey, string, string, string, string, string];

export const SLOTS: readonly SlotEntry[] = [
  ['hernandez', '10-10', '10:00', '12:00', 'Backyard play and sidewalk chalk', '10-02'],
  ['hernandez', '10-24', '14:00', '16:00', 'Park meetup', '10-14'],
  ['hernandez', '11-07', '09:30', '11:30', 'Library then snacks', '10-29'],
  ['hernandez', '11-21', '15:00', '17:00', 'Greenbelt walk', '11-12'],
  ['hernandez', '12-05', '10:00', '12:00', 'Cocoa and crafts', '12-01'],
  ['hernandez', '12-12', '13:00', '16:00', 'Backyard games', '12-01'],
  ['hernandez', '12-13', '10:00', '12:00', 'Cookie decorating', '12-01'],
  ['hernandez', '12-19', '15:00', '18:00', 'Potluck and play', '12-02'],
  ['anderson', '10-17', '10:00', '13:00', 'Easy trail hike', '10-06'],
  ['anderson', '12-06', '11:00', '13:00', 'Indoor play, rain plan included', '11-27'],
  ['brooks', '10-31', '13:00', '15:00', 'Costume playdate', '10-20'],
  ['brooks', '11-14', '10:00', '12:00', 'Playground morning', '11-03'],
  ['brooks', '12-12', '09:00', '11:00', 'Pancakes and play', '11-30'],
  ['chen', '11-28', '14:00', '17:00', 'Board games for teens', '11-16'],
  ['chen', '12-20', '14:00', '16:00', 'Dumpling making', '12-02'],
  ['davis', '10-03', '10:00', '12:00', 'Reading hour and snacks', '10-01'],
  ['davis', '11-14', '15:00', '17:00', 'Yard games', '11-05'],
  ['davis', '12-19', '10:00', '13:00', 'Cookie day', '12-01'],
];

/** [requester, index into SLOTS, status, message, sent on] */
export type RequestEntry = readonly [FamilyKey, number, 'pending' | 'accepted' | 'declined', string, string];

export const REQUESTS: readonly RequestEntry[] = [
  ['brooks', 0, 'accepted', 'We would love to join for chalk time.', '10-05'],
  ['anderson', 1, 'accepted', 'Count us in for the park.', '10-16'],
  ['chen', 3, 'declined', 'Could two teens tag along?', '11-15'],
  ['anderson', 4, 'pending', 'Cocoa sounds perfect. Room for two kids?', '12-02'],
  ['brooks', 5, 'pending', 'We will bring a kickball.', '12-02'],
  ['davis', 7, 'pending', 'Can Grandma come too?', '12-03'],
  ['hernandez', 11, 'accepted', 'Playground morning works for us.', '11-06'],
  ['hernandez', 17, 'pending', 'We are very serious about cookies.', '12-02'],
  ['chen', 8, 'accepted', 'Our teen can help carry snacks.', '10-09'],
  ['davis', 10, 'declined', 'Is there room for three littles?', '10-23'],
  ['brooks', 16, 'accepted', 'Yard games, yes please.', '11-08'],
  ['anderson', 14, 'pending', 'We want to learn dumplings!', '12-03'],
];
