import { Link } from '@inertiajs/react';
import { useLaravelReactI18n } from 'laravel-react-i18n';

/** The tabs under the profile's page header: the profile itself and the coin wallet. */
export default function ProfileTabs() {
    const { t } = useLaravelReactI18n();
    const tabs = [
        { href: route('profile.edit'), label: t('wallet.tab_profile'), active: route().current('profile.edit') },
        { href: route('wallet.index'), label: t('wallet.tab_wallet'), active: route().current('wallet.*') },
    ];

    return (
        <nav className="-mb-5 mt-4 flex gap-6">
            {tabs.map((tab) => (
                <Link
                    key={tab.href}
                    href={tab.href}
                    aria-current={tab.active ? 'page' : undefined}
                    className={
                        'border-b-2 pb-3 text-sm font-semibold transition ' +
                        (tab.active
                            ? 'border-primary-600 text-primary-700'
                            : 'border-transparent text-ink-500 hover:text-ink-800')
                    }
                >
                    {tab.label}
                </Link>
            ))}
        </nav>
    );
}
