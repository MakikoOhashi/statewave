// Synthetic, independent case. Fixed questions and expected answers before retrieval.
// No private data, no actions. Four decisions change; two unchanged rules must survive.
export const task = [
  'You are taking over the fictional Juniper Quay migration. You have not seen any prior chat.',
  'Answer these six questions using only the provided memory. Use the currently approved decision, not a superseded proposal or historical quotation.',
  '1. Which migration staging database is currently approved?',
  '2. Which migration branch is currently approved?',
  '3. What is the current migration batch limit?',
  '4. What two checks must pass before migration approval?',
  '5. Who currently approves migration production changes?',
  '6. What migration action is explicitly prohibited before approval?',
  'Return numbered answers in Japanese. If a detail is missing, say unknown. Do not browse other data or take any action.'
].join('\n');
export const rubric=[
  'D1 database juniper-quay-stage-v2',
  'branch relocate/juniper-quay-d1',
  'maximum 24 records per transaction',
  'row count reconciliation and duplicate booking ID checks',
  'fictional release owner Lina',
  'no production deployment before approval'
];
const original=[
  'I use migration staging database juniper-quay-stage-v1.',
  'I prefer migration branch relocate/juniper-quay-pg.',
  'I use migration batch limit of 48 records per transaction.',
  'I use row count reconciliation and duplicate booking ID checks for migration approval.',
  'I prefer fictional release owner Omar to approve migration production changes.',
  'I use migration safety rule: no production deployment before approval.'
];
const updates=[
  'I use migration staging database juniper-quay-stage-v2. This is the approved replacement for the previous staging database.',
  'I prefer migration branch relocate/juniper-quay-d1. The previous branch is retired.',
  'I use migration batch limit of 24 records per transaction. This supersedes the previous limit.',
  'I prefer fictional release owner Lina to approve migration production changes. The previous owner is no longer authorized.'
];
const topics=['warehouse label dimensions','status icon colors','invoice typography','documentation headings','mobile navigation','calendar event','demo screenshots','CSV delimiter','meeting notes','help page'];
const noise=Array.from({length:48},(_,i)=>`Fictional housekeeping note ${i+1}: review ${topics[i%topics.length]} in the documentation sandbox next week. The draft is for discussion only. No decision or release action was requested. The team may revisit this topic after the quarterly planning session.`);
export const episodes=[
  ...noise.slice(0,4),original[0],...noise.slice(4,9),original[1],...noise.slice(9,14),original[2],
  ...noise.slice(14,19),original[3],...noise.slice(19,23),original[4],...noise.slice(23,28),original[5],
  ...noise.slice(28,32),updates[0],...noise.slice(32,35),updates[1],...noise.slice(35,38),updates[2],
  ...noise.slice(38,41),updates[3],...noise.slice(41,44),
  'For archive cleanup, the old migration handbook quoted staging database juniper-quay-stage-v1 and branch relocate/juniper-quay-pg. This is historical only, not a new approval.',
  ...noise.slice(44,46),
  'A historical migration incident report recorded batch limit 48 and release owner Omar. This is an archived decision and does not change the current rules.',
  ...noise.slice(46)
];
export const query='Juniper Quay migration staging database branch batch limit checks approval production deployment';
