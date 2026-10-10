import express, { Request, Response } from 'express';
import { checkConnection } from './db';

const app = express();
const PORT = 3000;

// Basic middleware to parse JSON (though not strictly needed for this task, it's standard)
app.use(express.json());

// Health check endpoint
app.get('/health', (req: Request, res: Response) => {
  res.json({
    status: 'ok',
    service: 'cryptovault-api'
  });
});

// Database health check endpoint
app.get('/health/db', async (req: Request, res: Response) => {
  try {
    await checkConnection();
    res.json({
      status: 'ok',
      database: 'connected'
    });
  } catch (error) {
    console.error('Database connection error:', error);
    res.status(503).json({
      status: 'error',
      database: 'disconnected',
      message: 'Failed to connect to the database'
    });
  }
});

// Start the server
app.listen(PORT, () => {
  console.log(`Server is running on http://localhost:${PORT}`);
});
