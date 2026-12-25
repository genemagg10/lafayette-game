# The game's look

Everything on screen uses the colors, type and pieces in [src/ui.css](../src/ui.css). Load order is `ui.css`, then `style.css`.

- **Type:** Overpass, everywhere. It is drawn from Highway Gothic, the lettering on the green signs over Highway 24. 800 for names and headings, 700 for buttons, 500 for reading. Sentence case, nothing under 13px, no spaced-out capitals. On a canvas use `UI_FONT` from `src/game/pieces.ts`. Outfit and Fraunces are only for painted shop signs in the town.
- **Color:** use the variables, never a new hex. Each accent has one job.
  - `--poppy`: the one thing to press next. One per screen.
  - `--sign`: where you are, and what is chosen.
  - `--water`: water, and the way to go on the map.
  - `--gem`: rewards.
  - `--stop`: brake and warnings.
- **Surfaces:** `.panel` (white) for reading and choosing. `.glass` (dark, see-through) for anything over the live town. No blur: it costs frames on a phone.
- **Radius:** 8, 12 or 20px (`--r-s`, `--r-m`, `--r-l`). Only thumb controls and the small map are round.

| Piece | Use it for |
| --- | --- |
| `.btn` | A button on a panel. Add `primary`, `big`, `wide`, `row` or `only-icon`. |
| `.btn.glass` | A button over the town. |
| `.btn.on` | The chosen one of several. Put them in a `.seg-row`. |
| `.sign` | A place name or a direction. It looks like a freeway sign, so nothing else gets it. |
| `.notice` | A few words that arrive and leave. `hud.notice('12 gems', 'gem')` shows one. |
| `.key` | A keyboard key: `Press <span class="key">E</span> to ride`. |
| `<svg class="icon"><use href="#i-map" /></svg>` | An icon. In code, `icon('map')`. The sheet is at the top of `index.html`, from [Lucide](https://lucide.dev); add new ones there. |

**On the map** the same rules hold, with three exceptions: house numbers are 12px, the credit line 11px, and badges use the colors of real road signs, which stay on the map (`KINDS` in `src/game/map/colors.ts`): brown for the outdoors, blue for getting around, red for food. Square badges are places, round yellow ones are things to do, and hollow ones are landmarks still to be found. Blue is only ever the way to go: the line, the arrows on the road, and the pin at the end.

Tap targets are at least 44px (`--tap`). Keep clear of the notch and home bar with `--edge-t`, `--edge-r`, `--edge-b` and `--edge-l`.
