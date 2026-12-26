import { createReadStream } from 'node:fs'
import { createInterface } from 'node:readline'
import { join } from 'node:path'
const [kind = 'access', client, account] = process.argv.slice(2)
if (!['audit', 'access'].includes(kind)) throw Error('请选择 access 或 audit')
const stream = createReadStream(join(process.env.KIVO_DATA_DIR || '.kivo-data', kind + '.jsonl'))
for await (const line of createInterface({ input: stream })) {
  const row = JSON.parse(line)
  if ((!client || client === row.client) && (!account || account === row.account)) console.log(line)
}
