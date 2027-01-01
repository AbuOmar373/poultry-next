import React from 'react';
import './stock/_components/customs.css';
import './stock/_components/custom-fields.css';
import './stock/_components/frappe-sync.css';
import { pageLanguage } from './language';
import { farmStyles } from './farm-assets';

export async function generateMetadata() {
  const { title, description } = await pageLanguage();
  return { title, description, icons: { icon: '/favicon.svg' } };
}

export default async function RootLayout({ children }) {
  const { lang, dir } = await pageLanguage();
  return (
    <html lang={lang} dir={dir}>
      <head>
        <link rel="stylesheet" href={farmStyles} />
        <link rel="stylesheet" href="/accounting.css" />
        <link rel="stylesheet" href="/stock.css" />
        <link rel="stylesheet" href="/stock-warehouses.css" />
        <link rel="stylesheet" href="/stock-reports.css" />
        <link rel="stylesheet" href="/stock-pickups.css" />
        <link rel="stylesheet" href="/stock-routes.css" />
        <link rel="stylesheet" href="/stock-quality.css" />
        <link rel="stylesheet" href="/stock-voucher.css" />
        <link rel="stylesheet" href="/stock-production.css" />
        <link rel="stylesheet" href="/stock-shop-floor.css" />
        <link rel="stylesheet" href="/stock-payroll.css" />
        <link rel="stylesheet" href="/stock-approvals.css" />
        <link rel="stylesheet" href="/stock-inventory-dimensions.css" />
        <link rel="stylesheet" href="/stock-fulfilments.css" />
        <link rel="stylesheet" href="/stock-trade-orders.css" />
        <link rel="stylesheet" href="/stock-parties.css" />
        <link rel="stylesheet" href="/stock-notifications.css" />
        <link rel="stylesheet" href="/accounting-lines.css" />
        <link rel="stylesheet" href="/accounting-payments.css" />
        <link rel="stylesheet" href="/accounting-journals.css" />
        <link rel="stylesheet" href="/accounting-ledger.css" />
        <link rel="stylesheet" href="/accounting-trial.css" />
        <link rel="stylesheet" href="/accounting-profit.css" />
        <link rel="stylesheet" href="/accounting-profit-chart.css" />
        <link rel="stylesheet" href="/accounting-receivables.css" />
        <link rel="stylesheet" href="/accounting-customers.css" />
        <link rel="stylesheet" href="/accounting-bank-feed.css" />
        <link rel="stylesheet" href="/accounting-bank-editor.css" />
        <link rel="stylesheet" href="/accounting-bank-directory.css" />
        <link rel="stylesheet" href="/accounting-reconciliation.css" />
        <link rel="stylesheet" href="/accounting-clearance-summary.css" />
        <link rel="stylesheet" href="/accounting-sales-tax.css" />
        <link rel="stylesheet" href="/accounting-company.css" />
        <link rel="stylesheet" href="/accounting-fiscal.css" />
        <link rel="stylesheet" href="/accounting-centers.css" />
        <link rel="stylesheet" href="/accounting-dimension-editor.css" />
        <link rel="stylesheet" href="/accounting-dimensions.css" />
        <link rel="stylesheet" href="/accounting-categories.css" />
        <link rel="stylesheet" href="/accounting-category-editor.css" />
        <link rel="stylesheet" href="/accounting-company-dashboard.css" />
        <link rel="stylesheet" href="/accounting-budgets.css" />
        <link rel="stylesheet" href="/accounting-allocation.css" />
        <link rel="stylesheet" href="/accounting-monthly.css" />
        <link rel="stylesheet" href="/accounting-budget-variance.css" />
        <link rel="stylesheet" href="/accounting-budget-variance-chart.css" />
        <link rel="stylesheet" href="/accounting-monthly-editor.css" />
        <link rel="stylesheet" href="/accounting-bank-entry-expanded.css" />
        <link rel="stylesheet" href="/accounting-cheques.css" />
        <link rel="stylesheet" href="/accounting-cheque-print.css" />
        <link rel="stylesheet" href="/accounting-cheque-templates.css" />
        <link rel="stylesheet" href="/accounting-cheque-position.css" />
        <link rel="stylesheet" href="/accounting-cheque-scan.css" />
        <link rel="stylesheet" href="/accounting-bank-import.css" />
        <link rel="stylesheet" href="/accounting-bank-rules.css" />
        <link rel="stylesheet" href="/item-units.css" />
        <link rel="stylesheet" href="/choice-search.css" />
        <link rel="stylesheet" href="/mobile-sheets.css" media="screen and (max-width: 720px)" />
      </head>
      <body>{children}</body>
    </html>
  );
}
