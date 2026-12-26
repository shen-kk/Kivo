import { createServer } from './server.js'
const app = await createServer()
app.enableShutdownHooks()
await app.listen(Number(process.env.SERVER_PORT || 3100), process.env.SERVER_HOST || '127.0.0.1')
console.log('Kivo Server ' + (await app.getUrl()))
