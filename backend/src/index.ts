import { checkConnection, getClient, query } from './db';
import { createApp } from './app';
import { createSepoliaTokenChecker } from './services/sepoliaTokenChecker';

const PORT = 3000;
const tokenChecker = createSepoliaTokenChecker();
const app = createApp({ query, checkConnection, getClient, tokenChecker });

// Start the server
app.listen(PORT, () => {
  console.log(`Server is running on http://localhost:${PORT}`);
});
