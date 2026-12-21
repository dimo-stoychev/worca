// tools/kit/exceptions.mjs — permanent exceptions to the look checks (look-rules.mjs): a look that feature CSS
// really must set on a library class, with the reason. A listed exception removes its entries from the checks, and a
// test requires that it still matches code. Empty today; every entry needs a reason a reviewer can weigh.
//
//   { file: 'ui/public/<part>.css', selector: '<the selector, one item of a list>', properties: ['height'], reason: '…' }
export const LOOK_EXCEPTIONS = Object.freeze([]);
