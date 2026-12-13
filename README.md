# Hue & Seek

A 3D camouflage party game for 2–12 players in a browser. Paint your character to match the scenery, pose, then try to escape your friends’ cameras. The host can add bots to either side. **Practice** starts a solo match immediately.

![First-person view of the mansion](screenshots/play.webp)

## Play locally

Use Node.js 22.12 or newer and a browser with WebGL 2. Run these commands in the project folder.

```sh
npm ci
npm run dev
```

Open [the game on this computer](http://127.0.0.1:3000/). The development server listens on the loopback interface. A localhost invite only works on this computer.

- **Try the painting mechanic** — Choose **Practice → Hide → Start practice**. Walk backward until you reach the wall. Press **E** to cling to the landscape, then **F**. Hold **Space** and click a patch of the landscape to sample its color. Release Space and press **G** to fill. Sample a second color and drag across your character to add detail. Choose **Lock in**.
- **Test a room** — Choose **Create room**, then **Copy invite**. Paste the link into a new tab or private window, enter a different nickname and join. You can also enter the six-character code through **Join room**. Set the teams, mode and timers before starting. The host can return everyone to the lobby from the game menu to invite more people.
- **Reconnect** — Reload the same tab within 30 seconds to reclaim a disconnected seat. Another connected player becomes host when the host disconnects. Leaving deliberately releases the seat immediately.

![Painting a disguise on the gallery wall](screenshots/paint.webp)

## Controls

| During | Controls |
| --- | --- |
| Moving | **WASD** move, **Shift** sprint, **Space** jump, **C** toggle crouch. Drag to look, use arrow keys or press **V** to lock the mouse. Scroll to zoom. |
| Hiding | **Q** cycle six poses, **B** switch view, **E** cling or drop, **WASD** climb or slide, **F** enter or leave paint mode. |
| Painting | Drag to paint, **Shift** drag to erase, right drag to orbit, **E** turn the model. **I** select the eyedropper, **B** brush, **G** fill, **X** clear, **Z** undo, **Y** redo. Hold **Space** to see behind your character. |
| Seeking | Click a suspect directly or press **F** to photograph the center of the view. **R** gives a temporary direction clue after its cooldown. |
| Waiting | **F** cycles through seekers. Choose **Fly** to explore. **H** makes a chirp that gives your position away briefly for a potential bonus. |
| Any room | **T** opens chat. **Esc** closes chat, releases mouse lock or opens the game menu. The round clock keeps running. |

On touchscreens use the stick to move, swipe to look, tap to photograph and use the on-screen paint tools. A mouse makes fine detail easier.

## Modes and scores

- **Hide & Seek** — Find every hider before the clock runs out. The teams switch roles each round.
- **Tag Along** — Each caught hider joins the search.
- **Double Take** — Everyone hides a decoy, then photographs other players’ decoys. You keep hunting even if yours gets caught.
- **Sneak Peek** — Study the disguises on a rotating display before the search.
- **Color Cup** — Both teams hide once per map. Each round divides 100 team points according to the proportion of hiders who escape or get caught.

Each photo that catches someone earns 100 individual points. Escaping earns 100, plus 25 if you chirped. A win in a team mode gives the original winning side another 50. Use **Show hiding spots** on the results screen to inspect the disguises.

## Maps

Choose **All maps** on the room or practice preview to jump to a level. With **Rotate maps** on, the host can select 12 rounds to visit every map in sequence. Turn it off to stay on a favorite.

The five Blender interiors feature paintable mannequins, a color wheel and metallic and roughness controls.

| Level | Places to try |
| --- | --- |
| Midnight Masquerade | Ballroom stairs, [wallpapered galleries](screenshots/gallery.webp) and a laundry behind the stairs |
| The Astral Library | Reading desks, twin staircases, bookshelves and a giant orrery |
| Citrus Conservatory | Market stalls, orange trees, a fountain and a raised terrace |
| The Velvet Moon | Velvet seats, dressing tables and a moonlit stage |
| Twilight Terminal | A train platform, luggage carts, waiting lounge and ticket counters |

Seven outdoor arenas feature chameleons and a simpler palette. They use the same hiding, painting and seeking rules.

![All twelve maps in the game](screenshots/maps.webp)

## Hosting for friends later

The game runs in a normal browser. Share a hosted room link through Discord when you are ready. No Discord app, bot token or separate account is needed.

**Simplest setup** — Run this project as one Node web service with [WebSocket support](https://render.com/docs/websocket). For example, on a [Render web service](https://render.com/docs/web-services) select Node 22.12 or newer, set the build command to `npm ci`, start command to `npm start` and health check to `/health`. Startup builds the client and serves it alongside `/play` on the supplied `PORT`. Keep one running instance. Room codes, paint and scores live in that process and clear on restart.

**Vercel or GitHub Pages** — Keep the Node service above for multiplayer. Set `GAME_SERVER` to its full secure WebSocket URL **when building the frontend**. Replace the example hostname with your own.

```sh
GAME_SERVER=wss://rooms.example.com/play npm run build
```

- For [Vercel](https://vercel.com/docs/builds/configure-a-build), set the environment variable in project settings and rebuild. The included `vercel.json` publishes `dist/`.
- For [GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages), publish the contents of `dist/` as the Pages site. Assets use relative paths so project subdirectories work.
- Optionally set `GAME_ORIGIN=https://your-site.example` on the Node service to accept browser connections from one exact origin. Omit the project path and trailing slash. Without `GAME_SERVER`, the client looks for `/play` on its own host. A static site alone can run Practice.

Use the same revision of the client and server. Share room links only with intended players. Anyone with a valid code can join an open lobby. The game is designed for casual matches with friends.

## Development

- `npm test` checks movement, maps, painting, scoring, visibility and game modes.
- `npm run test:rooms` exercises a full local room and a second independent one. Run it in another terminal with the development server running. Set `PORT` in both terminals to use a different local port.
- `npm run build` makes the static browser build. `npm run dev` watches client JavaScript. Refresh after browser changes and restart the server after changing shared rules, map metadata or server code.

All models and textures are included. Blender is only needed to regenerate the interior files. The generator was made with Blender 5.1 and exports Draco-compressed GLB models, baked Cycles lighting and the collision data in `src/interiors.json`. To regenerate the five rooms, run this from the project root using the Blender executable on your system.

```sh
blender --background --factory-startup --python-exit-code 1 --python art/interiors.py -- 48 manor library orangery theatre station
```

## Credits

The game uses original maps, models, artwork and synthesized sounds. [MECCHA CHAMELEON](https://store.steampowered.com/app/4704690/MECCHA_CHAMELEON/) and the supplied screenshots informed the camouflage mechanics and visual direction.

Interior textures include [Wood Table 001](https://polyhaven.com/a/wood_table_001), [Marble 01](https://polyhaven.com/a/marble_01), [Leather Red 03](https://polyhaven.com/a/leather_red_03), [Rough Linen](https://polyhaven.com/a/rough_linen) and [White Plaster Rough 02](https://polyhaven.com/a/white_plaster_rough_02) from Poly Haven under [CC0](https://polyhaven.com/license). The browser build includes third-party notices for Three.js, Google Draco, Lucide, Lilita One and Nunito in `licenses.txt`.
