# Testing

Run `npm test`.

Covered: CSV edge cases (quotes, embedded commas and newlines, BOM), dictionary parsing (types, choices, yes/no, validation, required, bad input), branching logic (conditional reveal, checkboxes, and/or/not/parentheses, numeric vs string comparison, blank values, unsupported syntax returning unknown).

Also covered (engine.test.ts): Epic timestamp formats, impossible dates, 2-digit years, window boundaries, date-only events, REDCap formatting, value validation, absence rules, and transfusion cases from spec section 19: order without administration, issued not given, same unit across sources, administration found outside blood bank, boundary crossing, missing quantity, mL without conversion, possible duplicates, given and returned conflict, no evidence.

Not yet covered: everything in "Not built yet" in DEVELOPMENT_STATUS.md. Clinical abstraction tests will use synthetic data only and report exact-field accuracy and false-positive rate separately.
