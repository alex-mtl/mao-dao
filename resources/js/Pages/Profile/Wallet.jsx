import AuthenticatedLayout from '@/Layouts/AuthenticatedLayout';
import PageHeader from '@/Components/PageHeader';
import Pagination from '@/Components/Pagination';
import ProfileTabs from '@/Components/ProfileTabs';
import { Head, Link } from '@inertiajs/react';
import { useLaravelReactI18n } from 'laravel-react-i18n';

const statusColors = {
    completed: 'border-success-300 bg-success-50 text-success-800',
    processing: 'border-warning-300 bg-warning-50 text-warning-800',
    failed: 'border-danger-300 bg-danger-50 text-danger-700',
};

export default function Wallet({ balance, status, pendingOrders, transactions }) {
    const { t, currentLocale } = useLaravelReactI18n();
    const number = new Intl.NumberFormat(currentLocale());
    const date = new Intl.DateTimeFormat(currentLocale(), { dateStyle: 'medium', timeStyle: 'short' });

    return (
        <AuthenticatedLayout header={<><PageHeader title={t('wallet.title')} /><ProfileTabs /></>}>
            <Head title={t('wallet.title')} />

            <div className="py-8">
                <div className="mx-auto max-w-4xl space-y-6 px-4 sm:px-6 lg:px-8">
                    {statusColors[status] && (
                        <p role="status" className={`rounded-xl border px-4 py-3 text-sm font-medium ${statusColors[status]}`}>
                            {t(`wallet.status_${status}`)}
                        </p>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-warm-200 bg-surface p-6 shadow-soft sm:p-8">
                        <div>
                            <p className="text-sm text-ink-500">{t('wallet.balance')}</p>
                            <p className="font-heading text-4xl font-bold text-ink-900">
                                {number.format(balance)}{' '}
                                <span className="text-lg font-semibold text-ink-500">{t('wallet.coins')}</span>
                            </p>
                        </div>
                        <Link
                            href={route('wallet.top-up')}
                            className="inline-flex items-center rounded-lg bg-primary-600 px-5 py-3 text-sm font-semibold text-white shadow-soft transition hover:bg-primary-700 focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-2"
                        >
                            {t('wallet.top_up')}
                        </Link>
                    </div>

                    {pendingOrders > 0 && (
                        <p className="text-sm text-ink-500">{t('wallet.pending', { count: pendingOrders })}</p>
                    )}

                    <div className="rounded-xl border border-warm-200 bg-surface p-6 shadow-soft sm:p-8">
                        <h2 className="font-heading text-lg font-bold text-ink-900">{t('wallet.history')}</h2>

                        {transactions.data.length === 0 ? (
                            <p className="mt-3 text-sm text-ink-500">{t('wallet.history_empty')}</p>
                        ) : (
                            <div className="mt-4 overflow-x-auto">
                                <table className="w-full text-left text-sm">
                                    <thead className="text-xs uppercase tracking-wider text-ink-400">
                                        <tr>
                                            <th className="py-2 pr-4 font-semibold">{t('wallet.date')}</th>
                                            <th className="py-2 pr-4 font-semibold">{t('wallet.operation')}</th>
                                            <th className="py-2 pr-4 text-right font-semibold">{t('wallet.amount')}</th>
                                            <th className="py-2 text-right font-semibold">{t('wallet.after')}</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-warm-200 text-ink-700">
                                        {transactions.data.map((row) => (
                                            <tr key={row.id}>
                                                <td className="py-2.5 pr-4">{row.at && date.format(new Date(row.at))}</td>
                                                <td className="py-2.5 pr-4">
                                                    {t(`wallet.type_${row.type}`)}
                                                    {row.note && <span className="block text-xs text-ink-500">{row.note}</span>}
                                                </td>
                                                <td className={`py-2.5 pr-4 text-right font-semibold ${row.amount > 0 ? 'text-success-600' : 'text-danger-600'}`}>
                                                    {row.amount > 0 ? '+' : ''}{number.format(row.amount)}
                                                </td>
                                                <td className="py-2.5 text-right">{number.format(row.balanceAfter)}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}

                        <Pagination links={transactions.links} className="mt-4" />
                    </div>
                </div>
            </div>
        </AuthenticatedLayout>
    );
}
