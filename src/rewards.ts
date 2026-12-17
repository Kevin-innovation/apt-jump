/** Coins for a week's first, second and third (a tie shares the place and its coins). */
export const PLACE_COINS = [5000, 3000, 2000] as const;
/** Coins for everyone who ran this many verified runs in the week. */
export const STEADY_COINS = 300;
export const STEADY_RUNS = 10;
/** Coins for the makers of the week's three most started maps (starts by others; a tie shares the place). */
export const MAKER_COINS = [3000, 2000, 1000] as const;
/** Coins for the makers whose maps got the most hearts in the week (a tie shares the place). */
export const HEART_COINS = [2000, 1000, 500] as const;
