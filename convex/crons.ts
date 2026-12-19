import { cronJobs } from 'convex/server';
import { internal } from './_generated/api';

const crons = cronJobs();
// Monday 00:05 in Korea (Sunday 15:05 UTC): pay the week that has just ended.
crons.weekly('pay weekly rewards', { dayOfWeek: 'sunday', hourUTC: 15, minuteUTC: 5 }, internal.rewards.payLastWeek, {});
// Every day at 04:30 in Korea: read notifications older than a month go.
crons.daily('prune notifications', { hourUTC: 19, minuteUTC: 30 }, internal.notifications.prune, {});
// Every day at 00:00 in Korea: the map of the day, and on Monday the week's challenge.
crons.daily('pick maps', { hourUTC: 15, minuteUTC: 0 }, internal.picks.pickNow, {});
// Every day at 00:10 in Korea: the automatic curation (Monday the week's 추천 and maker, the 1st the month's, January 1st the year's).
crons.daily('curate maps', { hourUTC: 15, minuteUTC: 10 }, internal.curation.run, {});
// Every day at 04:40 in Korea: run tickets over two days old go.
crons.daily('prune runs', { hourUTC: 19, minuteUTC: 40 }, internal.maptimes.pruneRuns, {});
export default crons;
