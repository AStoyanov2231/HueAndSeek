# Hide & Snap

A 3D prop hunt for 2–12 players in a browser. Copy an object from the room and hide among its lookalikes. Seekers win by photographing every hider in time. Play with friends, add bots to either side or try a solo round in **Practice**.

![A hider copying a suitcase in Twilight Terminal](screenshots/clone.webp)

## Play locally

Use Node.js 22.12 or newer and a WebGL 2 browser. From the project folder run

```sh
npm ci
npm run dev
```

Open [the local game](http://127.0.0.1:3000/). The development server listens on this computer only.

- For a solo round, choose **Practice → Hide** or **Practice → Seek**. Use **All maps** on the preview to pick a level.
- For multiplayer, choose **Create room**. Open the copied invite in another browser window, or use **Join room** with the six-character code. Local links only work on this computer.
- The host can switch modes, choose a map, adjust timers, move players between teams and add bots. Everyone sees the changes immediately. Click **Start match** when both teams have players.
- Returning to the same tab within 30 seconds of a disconnect restores your place. If the host leaves, another connected player takes over.

![Room settings and teams](screenshots/room.webp)

## Controls

| Action | Desktop |
| --- | --- |
| Move | **WASD** to walk, **Shift** to sprint, **Space** to jump, **C** to crouch before copying. |
| Look | Move the mouse freely. Click the scene if prompted to capture the mouse. **V** releases it. Use the wheel to zoom. |
| Copy a prop | Aim at an object within 8 m. Click or press **F** when it glows gold. Red means you need more space or must land first. The original stays in place. |
| Position the copy | **Q** and **R** rotate in 15° steps. **B** changes between first and third person. **X** returns to the walking character during setup. |
| Cling to a surface | Jump toward a wall or press **E** nearby. Use **WASD** to slide and climb, **Space** to climb, **Ctrl** to descend and **Shift** or **E** to drop. |
| Lock in | Press **Enter**. When all hiders lock in, the search starts. If your timer runs out before you choose a prop, the game picks one that fits. |
| Evade | In Prop Hunt, Tag Along and Team Cup, **Enter** unlocks your prop during the search. Move, copy another object and lock again. |
| Seek | Aim and click or press **F** to take a photo. Press **R** when the clue is ready for a rough direction and distance. |
| Watch | Hold the right mouse button and move to orbit your prop. During the search, **F** cycles through seeker views. **5** toggles the free camera. **H** or **1** chirps and briefly reveals your position. |
| Room | **T** opens chat. **Esc** opens the menu. The match timer keeps running. |
| Fullscreen | Press **G** during play or use the fullscreen button in the game menu. |

On touchscreens use the left stick, swipe the scene to look and tap a prop to copy or photograph it. The on-screen buttons control movement, rotation and locking.

![A seeker's view](screenshots/play.webp)

## Modes and scores

- **Prop Hunt** swaps the teams’ roles each round. Survive the search or find all the hiders.
- **Tag Along** turns caught players into seekers.
- **Double Take** lets everyone hide a stationary decoy, then hunt the other players’ decoys. You keep hunting if yours gets caught.
- **Sneak Peek** shows seekers the disguises on a rotating stand before the search. The locations stay secret and the disguises stay put.
- **Team Cup** plays both sides on each map. Each round splits 100 team points according to the proportion of hiders who escape or get caught.

Each catch or escape is worth 100 individual points. A hider who chirps and escapes earns another 25. Outside Double Take, members of the winning side also earn 50. Select **Show hiding spots** after the round to inspect the props.

## Maps

Each map covers 42 × 42 metres. The main space connects to four wings. With **Rotate maps** on, five rounds or five Team Cup pairs visit every level.

| Level | Places to try |
| --- | --- |
| Midnight Masquerade | [Gallery](screenshots/gallery.webp), ballroom, billiards room, copper kitchen and royal suite |
| The Astral Library | [Observatory](screenshots/observatory.webp), reading room, bindery and card catalogue |
| Citrus Conservatory | Lily court, citrus market, garden café and herbarium |
| The Velvet Moon | Stage, wardrobe, jazz lounge, rehearsal and projection rooms |
| Twilight Terminal | [Walk-in train](screenshots/train.webp), clock shop, left luggage, dining saloon and parcel depot |

![Five playable levels](screenshots/maps.webp)

## Hosting for friends later

The game runs in a normal browser. Share a hosted room link through Discord when you are ready. No Discord app or account integration is required.

The simplest setup is a single Node web service with WebSocket support. Install with `npm ci`, start with `npm start` and use `/health` for the health check. Startup builds the client and serves it alongside `/play` on the supplied `PORT`. Keep one running instance. Room codes, prop choices and scores live in that process and clear on restart.

To use Vercel or GitHub Pages for the frontend, run the room server separately. Set `GAME_SERVER` to its full secure WebSocket URL **when building the frontend**. Replace the example hostname with your own.

```sh
GAME_SERVER=wss://rooms.example.com/play npm run build
```

- For [Vercel](https://vercel.com/docs/builds/configure-a-build), set the environment variable in project settings and rebuild. The included `vercel.json` publishes `dist/`.
- For [GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages), publish the contents of `dist/`. Assets use relative paths.
- Optionally set `GAME_ORIGIN=https://your-site.example` on the Node service to accept one exact browser origin, without a path or trailing slash. Without `GAME_SERVER`, the client looks for `/play` on its own host. Practice also works on a static site.

Use matching revisions of the client, server and levels. Anyone with a valid code can join an open room. This game is intended for casual matches with friends.

## Development

- `npm test` checks the maps, movement, prop placement, visibility, scoring and game modes.
- `npm run test:rooms` exercises a full local room and a second independent one. Run it in another terminal while the development server is running. Set `PORT` in both terminals to use a different local port.
- `npm run build` makes the static browser build. `npm run dev` watches client JavaScript. Refresh after browser changes and restart the server after changing shared rules, map metadata or server code.

All models and textures are included. Blender is only needed to regenerate the levels. The generator uses Blender 5.1 to export Draco-compressed GLB models, Cycles lighting, prop identifiers, collision data and surface measurements in `src/interiors.json`. To regenerate the five levels from the project root, run

```sh
blender --background --factory-startup --python-exit-code 1 --python art/interiors.py -- 56 manor library orangery theatre station
```

## Credits

The maps, models, illustrations and synthesized audio were made for Hide & Snap. The supplied screenshots and [MECCHA CHAMELEON](https://store.steampowered.com/app/4704690/MECCHA_CHAMELEON/) informed the visual direction. [Game8’s controls guide](https://game8.jp/meccha-chameleon/821876) informed the wall movement and spectator controls.

Interior textures include [Wood Table 001](https://polyhaven.com/a/wood_table_001), [Marble 01](https://polyhaven.com/a/marble_01), [Leather Red 03](https://polyhaven.com/a/leather_red_03), [Rough Linen](https://polyhaven.com/a/rough_linen) and [White Plaster Rough 02](https://polyhaven.com/a/white_plaster_rough_02) from Poly Haven under [CC0](https://polyhaven.com/license). The browser build includes notices for Three.js, fflate, Google Draco, Lucide, Lilita One and Nunito in `licenses.txt`.
