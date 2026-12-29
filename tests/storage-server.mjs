import { createServer } from '../apps/server/dist/server.js'

const app = await createServer(undefined, [{ id: 'memo', name: '便签' }])
process.once('disconnect', async () => {
  await app.close()
  process.exit(0)
})
await app.listen(0, '127.0.0.1')
process.send(await app.getUrl())
