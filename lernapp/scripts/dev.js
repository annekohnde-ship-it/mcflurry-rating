// Startet API (Neustart bei Änderungen) und Vite zusammen.
import { spawn } from 'node:child_process'
const run = (args) => spawn(process.execPath, args, { stdio: 'inherit' })
const procs = [run(['--watch-path=server', '--watch-path=shared', 'server/index.js']), run(['node_modules/vite/bin/vite.js'])]
const stop = () => { procs.forEach((p) => p.kill()); process.exit() }
process.on('SIGINT', stop); process.on('SIGTERM', stop)
procs.forEach((p) => p.on('exit', stop))
