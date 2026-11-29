import AuthenticatedLayout from '@/Layouts/AuthenticatedLayout';
import Badge from '@/Components/Badge';
import PageHeader from '@/Components/PageHeader';
import PrimaryButton from '@/Components/PrimaryButton';
import ProfileTabs from '@/Components/ProfileTabs';
import { Head, Link, useForm } from '@inertiajs/react';
import { useLaravelReactI18n } from 'laravel-react-i18n';

export default function TopUp({ balance, packs, currency, available, sandbox, status }) {
    const { t, currentLocale } = useLaravelReactI18n();
    const number = new Intl.NumberFormat(currentLocale(), { maximumFractionDigits: 1 });
    const money = new Intl.NumberFormat(currentLocale(), { style: 'currency', currency });
    const { data, setData, post, processing } = useForm({ pack: packs[0].key });
    const selected = packs.find((pack) => pack.key === data.pack);

    const submit = (event) => {
        event.preventDefault();
        post(route('wallet.orders.store'));
    };

    return (
        <AuthenticatedLayout header={<><PageHeader title={t('wallet.top_up_title')} /><ProfileTabs /></>}>
            <Head title={t('wallet.top_up_title')} />

            <div className="py-8">
                <form onSubmit={submit} className="mx-auto max-w-4xl space-y-6 px-4 sm:px-6 lg:px-8">
                    <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-ink-500">
                        <Link href={route('wallet.index')} className="font-medium text-primary-600 hover:underline">
                            ← {t('wallet.back')}
                        </Link>
                        <span>
                            {t('wallet.balance')}: <strong className="text-ink-900">{number.format(balance)}</strong>
                        </span>
                    </div>

                    {(status === 'cancelled' || status === 'error') && (
                        <p role="status" className="rounded-xl border border-warning-300 bg-warning-50 px-4 py-3 text-sm font-medium text-warning-800">
                            {t(`wallet.status_${status}`)}
                        </p>
                    )}
                    {!available && (
                        <p className="rounded-xl border border-warning-300 bg-warning-50 px-4 py-3 text-sm font-medium text-warning-800">
                            {t('wallet.unavailable')}
                        </p>
                    )}
                    {available && sandbox && <p className="text-sm text-warning-600">{t('wallet.sandbox')}</p>}

                    <fieldset>
                        <legend className="font-heading text-lg font-bold text-ink-900">{t('wallet.choose_pack')}</legend>
                        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                            {packs.map((pack) => (
                                <label
                                    key={pack.key}
                                    className={
                                        'cursor-pointer rounded-xl border-2 bg-surface p-4 shadow-soft transition focus-within:ring-2 focus-within:ring-primary-500 ' +
                                        (data.pack === pack.key ? 'border-primary-600 outline outline-4 outline-primary-500' : 'border-warm-200 hover:border-warm-300')
                                    }
                                >
                                    <input
                                        type="radio"
                                        name="pack"
                                        value={pack.key}
                                        checked={data.pack === pack.key}
                                        onChange={() => setData('pack', pack.key)}
                                        className="sr-only"
                                    />
                                    <span className="flex items-start justify-between gap-2">
                                        <span className="font-heading text-2xl font-bold text-ink-900">{number.format(pack.coins)}</span>
                                        {pack.bonusPercent > 0 && (
                                            <Badge color="success">{t('wallet.bonus', { percent: number.format(pack.bonusPercent) })}</Badge>
                                        )}
                                    </span>
                                    <span className="block text-sm text-ink-500">{t('wallet.coins')}</span>
                                    <span className="mt-3 block text-lg font-semibold text-ink-900">{money.format(pack.cents / 100)}</span>
                                    <span className="block text-xs text-ink-500">
                                        {t('wallet.per_100', {
                                            price: `${new Intl.NumberFormat(currentLocale(), { minimumFractionDigits: 2 }).format(pack.centsPer100)}¢`,
                                        })}
                                    </span>
                                </label>
                            ))}
                        </div>
                    </fieldset>

                    <div>
                        <PrimaryButton disabled={!available} loading={processing}>
                            {t('wallet.pay', { price: money.format(selected.cents / 100) })}
                        </PrimaryButton>
                        <p className="mt-2 text-xs text-ink-500">{t('wallet.paypal_note')}</p>
                    </div>
                </form>
            </div>
        </AuthenticatedLayout>
    );
}
