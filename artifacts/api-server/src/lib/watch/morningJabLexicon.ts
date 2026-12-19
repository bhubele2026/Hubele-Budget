// (Watch W4) THE ONLY WORDS A DRAFTED JAB MAY USE. A jab is one short dry sentence about the SPENDING or the THING
// (the card, the cart, the receipt). Every word of it must be on this list, or be the whole printed name of the line it
// follows (see morningDraft.ts). The list is closed on purpose: it holds nothing that names or points at a person,
// states a money fact (over, left, paid, free, refund), a number, a time or a history ("again", "usual", "tomorrow"),
// a negation, an instruction, a judgement of a person or body, a finance product, or a rude word. A test pins that
// none of those is on it. Add a word only after checking it against that test's list.
//
// (Final review) Also off the list: anything that says what happened to money (spent, lost, vanished, money, went),
// accuses or flirts (sneaky, suspicious, frisky, winked), names a meal or a time (lunch, week, season, past), or reads
// as a command or an instruction (look, read, do, swipe, plan, have). A jab must also START with "The " or "That "
// (so it cannot be a command) and holds no name at all (morningDraft.ts).

const WORDS = `
a about across along an and around as at be been being bold boldly bravely brave breezy brightly bubbly busy by
but calm calmly caffeinated casual casually cheerful cheerfully circus clearly cozy crispy curious dramatic
dramatically eager eagerly fancy flashy gleeful gleefully glossy glowing happily happy
here if in into is it its jolly jumpy like lively loud loudly merrily merry mischievous noisy of on onto or perky playful
playfully polite politely quiet quietly quite rather restless rowdy shiny silly sleek slowly smooth
smoothly snazzy soft softly so speedy spooky stylish
sunny sweet swift swiftly tasty that the theatrical there these this those through to totally
truly unbothered unstoppable upon very was were with zesty

budget budgets takeout persuasive app apps aisle banner basket bag bags blanket bottle box boxes burger button cake calculator
candle card cards cart carts checkout circus coffee coin coins cookie cookies couch dessert
donut donuts engine envelope espresso fireworks fries festival fridge gadget gadgets gizmo
hat jacket jar juice kitchen ladder lamp latte ledger line lines mall menu
mug number numbers package packages pantry parade parcel party pillow pizza plant purchase
purchases rocket receipt receipts rollercoaster salad sandwich scarf screen shirt
shoes snack snacks soda sofa spotlight spending spreadsheet stage sticker store stores
storm sweater table tab taco tea toy toys wallet wave widget
window

believes browsed browses celebrated celebrates celebrating
dances danced dancing did enjoyed enjoys feeling feels felt
floated floats gets getting got glided glides has having
hummed hums jumped jumping jumps knocked knocks laughed laughs leapt leaps liked likes
loved loves made makes making
played plays playing ran rolled rolling rolls running sailed sails sang
shone shines sings singing spun spins spinning
sprinted sprinting sprints strolled strolling strolls tapped taps
thought thinks waved waves wanders wandered wandering wanted wants wrapped wraps zoomed
zooming zooms are seems seemed sounds sounded
`;

/** The allowed words: lower-case letters only, sorted, no duplicates. */
export const JAB_LEXICON: readonly string[] = [...new Set(WORDS.split(/\s+/).filter(Boolean))].sort();
const SET: ReadonlySet<string> = new Set(JAB_LEXICON);
export const inJabLexicon = (w: string): boolean => SET.has(w);
