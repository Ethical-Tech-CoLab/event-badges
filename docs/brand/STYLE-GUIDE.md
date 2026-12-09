# The Uncommon Room: style guide

The supplied visual identity boards and campaign artwork are archived here so
future events can reuse the identity without reconstructing it from a badge.
This guide records the original direction and the later, explicit badge decisions.
Adding these references does **not** change existing badge output.

## Sources and precedence

1. **Brand direction:** the supplied identity boards define the visual language,
   named typefaces, colors, lockups, print inspiration, and voice.
2. **Invitation implementation:** the supplied HTML records an implementation
   using system serif fallbacks, Inter, a CSS-drawn mark, and envelope animation.
   It is an archived version, not a promise to match the current live invitation.
3. **Badge application:** the badge decisions below preserve the user's latest
   directions where they deliberately differ from the original materials.

The PNGs are reference artwork, not editable vector masters or font files. Do
not identify a typeface by guessing from a raster image: the board explicitly
names Instrument Serif and Inter, while the HTML explicitly declares its own
fallback stack.

### Visual identity board

![Uncommon Room visual identity board: open-room mark, lockups, palette, typography, print examples, campaign formats, digital applications and voice rules.](references/uncommon-room-design.png)

[Open the supplied high-res-named variant](references/uncommon-room-design-high-res.png).
Both supplied board files are **768 x 1152 pixels**; the filename "high res" does
not establish additional resolution. They are distinct supplied versions and
neither has been resampled, retouched, or substituted.

## 1. Identity and mark

**Name:** THE UNCOMMON ROOM.

**Tagline:** Where uncommon people meet uncommon ideas.

**Positioning:** An invitation-only salon at the emerging edge.

The standalone symbol is an outlined room with an opening on its right edge and
a detached square outside that opening: an opening for the unexpected. Keep the
opening and the outlier distinct. Do not close the room, move the outlier inside,
stretch the symbol, add shadows to the badge mark, or decorate it with new shapes.

The board shows:

- A primary vertical lockup: mark above the stacked room name.
- A horizontal lockup: mark beside the room name.
- A standalone mark.
- Reversed light-on-dark versions.

Use generous surrounding space and retain the mark's proportions. The supplied
board does not establish a numeric minimum size or clear-space unit; do not
present an invented measurement as a brand specification. Check legibility at
the actual output size.

The existing [badge SVG](../../assets/uncommon-room.svg) is an adaptation of the
invitation's CSS mark, not a supplied master. Use the archived artwork as the
visual reference; obtain an approved vector master for exact production matching.

## 2. Color

| Token | Hex | Role |
| --- | --- | --- |
| Paper | `#F3EFE6` | Warm primary ground |
| Ink | `#191918` | Primary text and dark ground |
| Oxblood / wine | `#642E39` | Accent, maroon ground, rules and envelope lining |
| Stone | `#B7ADA0` | Supporting neutral shown on the board |
| Patina | `#53685C` | Supporting green shown on the board |
| Light paper | `#FAF7F0` | Invitation HTML's lighter card surface |

Paper and ink lead; color signals the format. The supplied maroon cards use
ivory typography and marks. Ivory cards pair ink lettering with a restrained
oxblood rule or outlier. Avoid adding unrelated saturated colors.

The supplied imagery has paper texture and photographic lighting. These are
artwork treatments, not evidence that a different exact hex should replace the
declared palette. The current badges intentionally use flat, clean backgrounds
for legibility and predictable printing.

## 3. Typography

### Original identity board

- **Instrument Serif:** editorial headlines and display typography.
- **Inter:** details and body.
- Italic serif for the tagline or a short supporting thought.
- Spaced uppercase labels; strong headline hierarchy; restrained supporting copy.
- The board's stated direction is **editorial, not institutional**.

The original fonts are named directions, not bundled assets. No Instrument Serif
or Inter font binaries were supplied with this archive. Supply appropriately
licensed font files before requiring those exact faces in production.

### Archived invitation HTML

The archived source explicitly uses:

```css
--serif: "Iowan Old Style", Baskerville, "Times New Roman", serif;
--sans: Inter, "Helvetica Neue", Arial, sans-serif;
```

Its large headings use regular weight, tight leading and `letter-spacing: -.025em`.
Small invitation labels use uppercase text and generous tracking. The page embeds
no font files, so the actual face depends on the viewer's installed fonts.

### Current badge exception

- **THE UNCOMMON ROOM is bold**, per the badge revision.
- The upper-right host reads **ETHICAL / TECH / COLAB**, one word per line,
  right-aligned in **JetBrains Mono Regular**.
- Guest names retain the existing invitation-derived serif stack.
- Supporting badge copy retains the existing sans stack.

JetBrains Mono is an explicit badge choice, **not** the typeface named in the
original brand board. The font is embedded offline and its
[SIL OFL notice](../../assets/JetBrainsMono-OFL.txt) is retained. The serif/sans
fallbacks still require approval on the final print computer.

## 4. Layout and visual treatment

- Wide margins, generous negative space and a clear hierarchy.
- One unexpected offset, not competing embellishments.
- Thin rules to separate content or create a restrained accent.
- Centered vertical lockups for invitation/confirmation cards and the badge back.
- Left-aligned editorial compositions where shown in the landscape campaign art.
- Warm materials, candid conversation and human detail in photography.

Do not turn every item into a box, crowd the mark, compress a headline to fit, or
add decorative clutter. Maintain readable text and sufficient foreground/background
contrast in both ivory and dark treatments.

## 5. Voice and campaign references

**Personal. Curious. Quietly provocative.**

Make people feel chosen, not marketed to. Avoid VIP language, tech cliches and
generic promotional hype.

Examples from the supplied materials:

- Invitation: "WE THINK YOU SHOULD BE IN THIS ROOM."
- Inside card: "A ROOM FOR PEOPLE WHO THINK DIFFERENTLY."
- Confirmation: "YOU'RE IN GOOD COMPANY."
- Reminder: "TOMORROW, UNCOMMON COMPANY."
- Closing line: "Come curious. Leave different."

The board's example formats are **GOOD TROUBLE**, **EDGE CASE**, and
**THE NEXT BLOCK**, using oxblood, ink and patina respectively. These are
reference compositions, not new event names or badge categories to apply
automatically.

## 6. Current badge front and back

### Front

- Upper left: room mark plus bold **THE UNCOMMON ROOM**.
- Upper right: stacked **ETHICAL / TECH / COLAB** in embedded JetBrains Mono.
- Main field: first name, last name, title and optional organization.
- Below the rule: exactly three short background tags; optional evidence-backed
  personal graphic with visible attribution.
- **Do not display the colored ETC image.** It was explicitly removed because
  its colors clashed with the room palette.

### Back

- Large room mark above **THE / UNCOMMON / ROOM**, stacked and centered.
- Website **`ethical-tech-colab.github.io/website/`** at lower right,
  **below the rule**.
- No colored ETC image.

Retain the Ivory Invitation, Wine Salon and Editorial Split design studies.
The source imagery does not override the latest badge-specific positioning or
restore the removed ETC image.

## 7. Production and reuse

The standard identity board includes a **5 x 7 inch invitation / 600 gsm cotton /
letterpress + blind emboss** concept. That is inspiration for the invitation,
**not** the badge label size, paper weight or a selected manufacturing requirement.

The actual adhesive label or card-insert stock, sheet geometry, bleed, margins,
safe area and duplex alignment remain to be supplied. Do not infer them from
the raster references or from screen-preview proportions. Inspect all text and
the mark at final size; run a plain-paper alignment test before a print run.

Do not print unresolved identity matches or invented personal interests. Keep
actual attendee research, contact information and proofs out of the public
repository and published demo.

## 8. Archived reference inventory

All nine files were supplied by the user on **9 December 2026**. Filenames were
normalized for repository use; their contents are unchanged. The
[machine-readable manifest](references.json) records original filenames, dimensions,
byte counts and SHA-256 hashes. Source files are protected from Git newline
conversion by the repository's [attributes](../../.gitattributes).

| Reference | Supplied filename | Pixels / purpose |
| --- | --- | --- |
| [Identity board](references/uncommon-room-design.png) | `uncommon room design.png` | 768 x 1152; primary readable board |
| [High-res-named board](references/uncommon-room-design-high-res.png) | `uncommon room design high res.png` | 768 x 1152; distinct variant |
| [Invitation source](references/uncommon-room.html) | `uncommon-room.html` | Original HTML/CSS/JavaScript snapshot |
| [Email envelope](references/uncommon-room-email-envelope.png) | `uncommon-room-email-envelope.png` | 1152 x 768; dark envelope on paper |
| [Reminder](references/uncommon-room-reminder.png) | `uncommon room reminder.png` | 768 x 768; maroon reminder |
| [Maroon inside](references/uncommon-room-maroon-inside.png) | `uncommon room maroon inside.png` | 768 x 768; inner-card message |
| [Confirmation](references/uncommon-room-confirmation.png) | `uncommon room confirmation.png` | 768 x 768; ivory confirmation |
| [Luma square](references/uncommon-room-luma-square.png) | `uncommon room luma square.png` | 768 x 768; vertical lockup |
| [Luma landscape](references/uncommon-room-luma-graphic.png) | `Uncommon room Luma graphic.png` | 1152 x 768; horizontal composition |

The HTML is preserved as reference, not inserted into the badge renderer or
deployed in place of the live invitation. Its historical date, RSVP destination,
behavior and copy should be reviewed before reuse.

Brand ownership remains with The Uncommon Room / Ethical Tech CoLab. Archiving
the supplied materials does not assert an open license for the artwork or imply
that raster imagery is a production master.
