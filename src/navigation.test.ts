import { getNavItem, NAV_ITEMS } from './navigation';
import type { NavDestination } from './navigation';

function runNavigationTests() {
  console.log('=== NAVIGATION TESTS ===');
  let passed = 0;
  let total = 0;

  const assert = (condition: boolean, testName: string) => {
    total++;
    if (condition) {
      console.log(`✅ ${testName}`);
      passed++;
    } else {
      console.error(`❌ ${testName}`);
    }
  };

  const ids = NAV_ITEMS.map((item) => item.id);
  assert(
    ids.join(',') === 'wallet,exchange,pools,portfolio',
    'NAV_ITEMS exposes Wallet, Exchange, Pools, and Portfolio destinations'
  );

  const walletItem = getNavItem('wallet');
  assert(walletItem.implemented === true && walletItem.label === 'Wallet', 'Wallet destination is implemented');

  const unimplemented: NavDestination[] = ['exchange', 'pools', 'portfolio'];
  for (const dest of unimplemented) {
    const item = getNavItem(dest);
    assert(
      item.id === dest && item.implemented === false && item.description.length > 0,
      `${item.label} destination reports unimplemented Coming Soon state`
    );
  }

  const fallback = getNavItem('unknown' as NavDestination);
  assert(fallback.id === 'wallet', 'Unknown navigation destination falls back reliably to Wallet home');

  console.log(`\nResults: ${passed}/${total} passed.`);
  if (passed !== total) process.exit(1);
}

runNavigationTests();
