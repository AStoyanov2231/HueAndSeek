import { cp, mkdir, writeFile, readFile } from 'node:fs/promises'
import { build, context } from 'esbuild'

const dev = process.argv.includes('--dev')
const outdir = dev ? '.dev' : 'dist'
await mkdir(outdir, { recursive:true })
if (!dev) await cp('public', outdir, { recursive:true })
for(const file of ['draco_decoder.wasm','draco_wasm_wrapper.js','draco_decoder.js']) {
  await cp('node_modules/three/examples/jsm/libs/draco/gltf/'+file,outdir+'/'+file)
}

const fonts = ['@fontsource/lilita-one','@fontsource-variable/nunito']
for(const [i,name] of fonts.entries()) {
  await cp('node_modules/'+name+'/files/'+(i?'nunito-latin-wght':'lilita-one-latin-400')+'-normal.woff2',outdir+'/'+(i?'nunito':'lilita')+'.woff2')
}
const notices = await Promise.all([...fonts,'three','lucide'].map(async name => name+'\n'+await readFile('node_modules/'+name+'/LICENSE','utf8')))
notices.push('fflate (bundled with Three.js)\n'+(await readFile('node_modules/three/LICENSE','utf8')).replace(/^Copyright.*$/m,'Copyright (c) 2026 Arjun Barrett'))
notices.push('Google Draco decoder, distributed with Three.js\n'+await readFile('art/Apache-2.0.txt','utf8'))
await writeFile(outdir+'/licenses.txt', notices.join('\n\n'))
const options = {
  entryPoints:['src/main.js'], bundle:true, format:'esm', outdir, splitting:true,
  target:'es2022', minify:!dev, sourcemap:dev,
  define:{ GAME_SERVER:JSON.stringify(process.env.GAME_SERVER || '') }
}
if(dev) {
  const compiler=await context(options)
  await compiler.watch()
  // Wait for the first bundle before the HTTP server accepts requests.
  await compiler.rebuild()
} else await build(options)
