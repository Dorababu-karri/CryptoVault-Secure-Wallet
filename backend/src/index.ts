import { checkConnection, getClient, query } from './db';
import { createApp } from './app';
import { createSepoliaTokenChecker } from './services/sepoliaTokenChecker';
import { createSepoliaSettlementService } from './services/settlementRelayer';

const PORT = 3000;
const tokenChecker = createSepoliaTokenChecker();
const settlementService = createSepoliaSettlementService();
const app = createApp({ query, checkConnection, getClient, tokenChecker, settlementService });

// Start the server
app.listen(PORT, () => {
  console.log(`Server is running on http://localhost:${PORT}`);
  if (settlementService.relayerAddress) {
    console.log(
      `Gas relayer active: ${settlementService.relayerAddress} (min sponsored trade: ${settlementService.getMinSponsoredQuoteHuman()} cvUSDC)`
    );
  }
});
