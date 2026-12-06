"use client"
import Link from "next/link";
import { usePathname } from "next/navigation";
import { User, Lock, Tags, Download, Upload, Bell, Cable, BrainCircuit, Trash2 } from 'lucide-react';
import { cn } from "@/lib/utils";

const navItems = [
    { href: '/settings/general',  label: 'General',              icon: User },
    { href: '/settings/models', label: 'Models', icon: BrainCircuit },
    { href: '/settings/notifications', label: 'Notifications', icon: Bell },
    { href: '/settings/security', label: 'Security',      icon: Lock },
    { href: '/settings/api',      label: 'External API',  icon: Cable },
    { href: '/settings/labels',   label: 'Labels',        icon: Tags },
    { href: '/settings/export',   label: 'Export & Backups',     icon: Download },
    { href: '/settings/import',   label: 'Import from services', icon: Upload },
    { href: '/settings/trash',    label: 'Trash',         icon: Trash2 },
];

export default function SettingsLayout({
    children,
}: {
    children: React.ReactNode
}) {
    const pathname = usePathname();

    return (
        <div className="flex flex-col md:flex-row gap-0 min-h-[calc(100vh-120px)]">
            <nav className="w-full md:w-56 flex-shrink-0 md:border-r border-border/60">
                <ul className="flex md:flex-col gap-1 p-2 overflow-x-auto md:overflow-visible">
                    {navItems.map(item => (
                        <li key={item.href} className="flex-shrink-0">
                            <Link
                                href={item.href}
                                className={cn(
                                    "flex items-center gap-2.5 px-3 py-2 rounded-md text-sm transition-colors whitespace-nowrap",
                                    pathname === item.href
                                        ? 'bg-primary/15 text-primary font-medium'
                                        : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'
                                )}
                            >
                                <item.icon className="h-4 w-4 flex-shrink-0" />
                                {item.label}
                            </Link>
                        </li>
                    ))}
                </ul>
            </nav>
            <main className="flex-1 p-6 md:p-8 min-w-0">
                {children}
            </main>
        </div>
    )
}
