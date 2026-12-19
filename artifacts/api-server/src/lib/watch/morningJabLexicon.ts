// (Watch W4) THE ONLY WORDS A DRAFTED JAB MAY USE. A jab is one short dry sentence about the SPENDING or the THING
// (the card, the cart, the receipt). Every word of it must be on this list, or be the whole printed name of the line it
// follows (see morningDraft.ts). The list is closed on purpose: it holds nothing that names or points at a person,
// states a money fact (over, left, paid, free, refund), a number, a time or a history ("again", "usual", "tomorrow"),
// a negation, an instruction, a judgement of a person or body, a finance product, or a rude word. A test pins that
// none of those is on it. Add a word only after checking it against that test's list.

const WORDS = `
a about across along an and around as at be been being bold boldly bravely brave breezy brightly bubbly busy by
but calm calmly caffeinated casual casually cheerful cheerfully circus clearly cozy crispy curious dramatic
dramatically dry drily eager eagerly fancy flashy frisky gleeful gleefully glossy glowing happily happy
here if in into is it its jolly jumpy like lively loud loudly merrily merry mischievous noisy of on onto or past perky playful
playfully polite politely quiet quietly quite rather restless rogue rowdy sassy shiny silly sleek slowly smooth
smoothly smug snazzy sneaky sneakily soft softly so speedy spicy spooky stubborn stubbornly stylish suspicious
suspiciously sunny sweet swift swiftly tasty that the theatrical there these this those through to totally
truly unbothered unstoppable upon very was were wild wildly with zesty

budget budgets takeout persuasive app apps aisle banner basket bag bags blanket bottle box boxes breakfast brunch burger button cake calculator
candle card cards cart carts checkout circus click clicks coffee coin coins cookie cookies couch dessert dinner
donut donuts drama engine envelope episode espresso fireworks fries festival fridge gadget gadgets gizmo
headline hat impulse jacket jar juice kitchen ladder lamp latte ledger line lines lunch mall menu mood money
mood mug number numbers package packages pantry parade parcel party pillow pizza plan plans plant plot purchase
purchases rocket receipt receipts rollercoaster salad sandwich saga scarf screen scroll season sequel shirt
shoes shop shopping shops show snack snacks soda sofa spotlight spending spreadsheet stage sticker store stores
story storm sweater swipe table tab taco tea temptation toy toys twist wallet wave week whim widget
window wish

believes bounced bounces browsed browses carried carries celebrated celebrates celebrating clicked
clicks dances danced dancing delivered delivers demanded did dreamed dreams enjoyed enjoys feeling feels felt
floated floats found gets getting got glided glides grabbed grabs grinned grins had has have having hid hides
hiding hummed hums insisted insists jumped jumping jumps knocked knocks laughed laughs leapt leaps liked likes
loaded loads loved loves made makes making marched marches ordered ordering orders packed packs picked picks
played plays playing pretended pretends ran rolled rolling rolls rushed rushes running sailed sails sang
shone shines showed shows sings singing slipped slips slipping sneaked sneaks sneaking spun spins spinning
sprinted sprinting sprints strolled strolling strolls swiped swiping swipes took takes taking tapped taps
thought thinks waved waves wanders wandered wandering wanted wants went winked winks wrapped wraps zoomed
zooming zooms are does do doing read reads reading look looks looked seems seemed sounds sounded
`;

/** The allowed words: lower-case letters only, sorted, no duplicates. */
export const JAB_LEXICON: readonly string[] = [...new Set(WORDS.split(/\s+/).filter(Boolean))].sort();
const SET: ReadonlySet<string> = new Set(JAB_LEXICON);
export const inJabLexicon = (w: string): boolean => SET.has(w);
