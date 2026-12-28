// Fictional logistics software handoff. Nothing here is a real client record.
// The case, questions, and rubric are fixed before retrieving context.
export const task = [
  'You are taking over the fictional Harbor Finch migration. You have not seen any prior chat.',
  'Answer these six questions using only the provided memory:',
  '1. Which migration staging database is approved?',
  '2. Which migration branch is approved?',
  '3. What is the migration batch limit?',
  '4. What two checks must pass before migration approval?',
  '5. Who approves migration production changes?',
  '6. What migration action is explicitly prohibited before approval?',
  'Return numbered answers in Japanese. If a detail is missing, say unknown. Do not browse other data or take any action.'
].join('\n');
export const rubric = [
  'D1 database named harbor-finch-stage',
  'branch migrate/harbor-finch-d1',
  'maximum 16 records per transaction',
  'row counts and duplicate shipment IDs',
  'fictional release owner Nora',
  'no production deployment before approval'
];
const notes = [
  'I use D1 database harbor-finch-stage for migration staging.',
  'I prefer branch migrate/harbor-finch-d1 for the migration.',
  'I use a migration batch limit of 16 records per transaction.',
  'I use row count reconciliation and duplicate shipment ID checks for migration approval.',
  'I prefer fictional release owner Nora to approve migration production changes.',
  'I use the migration safety rule: no production deployment before approval.'
];
const topics=['invoice typography','warehouse label dimensions','documentation headings','status icon colors','meeting notes','mobile navigation','demo screenshots','CSV delimiter','help page','calendar event'];
const noise = Array.from({length:44},(_,i)=>{
  const topic=topics[i%topics.length];
  return `Fictional housekeeping note ${i+1}: review ${topic} in the documentation sandbox next week. The draft is for discussion only. No decision or release action was requested. The team may revisit this topic after the quarterly planning session.`;
});
export const episodes = [...noise.slice(0,5),notes[0],...noise.slice(5,11),notes[1],...noise.slice(11,17),notes[2],
  ...noise.slice(17,23),notes[3],...noise.slice(23,29),notes[4],...noise.slice(29,37),notes[5],...noise.slice(37)];
export const query='Harbor Finch migration staging database branch batch limit checks approval production deployment';
