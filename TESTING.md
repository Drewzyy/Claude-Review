# Testing

Run `npm test`.

Covered: CSV edge cases (quotes, embedded commas and newlines, BOM), dictionary parsing (types, choices, yes/no, validation, required, bad input), branching logic (conditional reveal, checkboxes, and/or/not/parentheses, numeric vs string comparison, blank values, unsupported syntax returning unknown).

Not yet covered: everything in "Not built yet" in DEVELOPMENT_STATUS.md. Clinical abstraction tests will use synthetic data only and report exact-field accuracy and false-positive rate separately.
