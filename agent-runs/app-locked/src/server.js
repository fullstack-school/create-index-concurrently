import { createServer } from 'node:http';
import { createOrder, listOrders } from './orders.js';

const server = createServer(async (req, res) => {
  const match = req.url.match(/^\/customers\/(\d+)\/orders$/);
  if (!match) return res.writeHead(404).end();
  try {
    if (req.method === 'GET') {
      return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(await listOrders(match[1])));
    }
    let body = '';
    for await (const chunk of req) body += chunk;
    const order = await createOrder(match[1], JSON.parse(body).totalCents);
    res.writeHead(201, { 'content-type': 'application/json' }).end(JSON.stringify(order));
  } catch (err) {
    console.error(err);
    res.writeHead(500).end();
  }
});

server.listen(process.env.PORT ?? 3000);
