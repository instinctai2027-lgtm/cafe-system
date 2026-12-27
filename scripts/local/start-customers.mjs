/**
 * The customer port.
 *
 * Same build, same database, same environment as the till - one switch apart.
 * The staff system keeps 3000; this process answers 3001 with the menu, the
 * table and kiosk ordering pages and the customer's own follow-up, and gives a
 * 404 to everything that belongs to the staff (see src/middleware.ts).
 *
 * Start it with: npm run local:customers
 */
process.env.CUSTOMER_ONLY = '1';
process.env.PORT = process.env.CUSTOMERS_PORT ?? '3001';

await import('./start.mjs');
