import { checkConnection, getClient, query } from './db';
import { createApp } from './app';

const PORT = 3000;
const app = createApp({ query, checkConnection, getClient });

// Start the server
app.listen(PORT, () => {
  console.log(`Server is running on http://localhost:${PORT}`);
});
