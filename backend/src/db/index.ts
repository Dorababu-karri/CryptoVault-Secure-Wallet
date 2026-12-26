import dns from 'dns';
import net from 'net';
import { Pool } from 'pg';
import dotenv from 'dotenv';

dotenv.config();

const publicDnsResolver = new dns.Resolver();
publicDnsResolver.setServers(['8.8.8.8', '1.1.1.1']);

function lookupWithPublicDnsFallback(
  hostname: string,
  options: dns.LookupOptions,
  callback: (
    err: NodeJS.ErrnoException | null,
    address: string | dns.LookupAddress[],
    family?: number
  ) => void
): void {
  dns.lookup(hostname, options, (err, address, family) => {
    if (!err) {
      callback(null, address, family);
      return;
    }

    publicDnsResolver.resolve4(hostname, (resolveErr, addresses) => {
      if (resolveErr || !addresses || addresses.length === 0) {
        callback(err, '');
        return;
      }

      if (options && options.all) {
        callback(
          null,
          addresses.map((ip) => ({ address: ip, family: 4 }))
        );
      } else {
        callback(null, addresses[0], 4);
      }
    });
  });
}

function createPgSocket(): net.Socket {
  const socket = new net.Socket();
  const originalConnect = socket.connect.bind(socket);

  socket.connect = ((...args: unknown[]) => {
    if (typeof args[0] === 'number' && typeof args[1] === 'string') {
      return originalConnect({
        port: args[0],
        host: args[1],
        lookup: lookupWithPublicDnsFallback as net.LookupFunction,
      });
    }
    return (originalConnect as (...a: unknown[]) => net.Socket)(...args);
  }) as typeof socket.connect;

  return socket;
}

const pool = new Pool({
  host: process.env.DATABASE_HOST || 'localhost',
  port: parseInt(process.env.DATABASE_PORT || '5432'),
  database: process.env.DATABASE_NAME || 'cryptovault',
  user: process.env.DATABASE_USER || 'postgres',
  password: process.env.DATABASE_PASSWORD || 'password',
  stream: createPgSocket,
  ssl: {
    rejectUnauthorized: false,
  },
});

export const query = (text: string, params?: unknown[]) => {
  return pool.query(text, params);
};

export const getClient = () => {
  return pool.connect();
};

export const checkConnection = async () => {
  const client = await pool.connect();
  try {
    const result = await client.query('SELECT NOW()');
    return result;
  } finally {
    client.release();
  }
};
