# Third-party notices

The runtime reuses code and techniques from two MIT-licensed projects. Both are
used as libraries or ported techniques only; neither is the runtime itself.

## Freefall (MIT)

Used as a library behind the seam traits named in `freefallLibraries` of the
runtime plan. A seam only links Freefall code when it is listed there:

- `ChangeGate` and `Capture` (`FreefallClient` frame gate and capture sources)
- `AxCheck` (`ElementTable` and AX hit-test)
- `SafetyGate` (`freefall-gate`, an extra rule layer that can only add `confirm` or `deny`)
- `TakeoverWatch` (`InputTap` and `KillSwitch`)

The MIT licence text and copyright line of Freefall are reproduced here when a
seam first links its code.

## Open Skydive (MIT OR Apache-2.0)

Techniques ported (re-implemented, not linked), as named in `portFromOpenSkydive`:

- `ax::decide` rules for the AX click check
- `AimCheck` aim calibration after repeated AX mismatches
- colour-blob detection on raw BGRA frames
