"use client"
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Upload, FileJson, AlertCircle } from 'lucide-react';

type Format = 'vikunja' | 'todoist' | 'csv';

const formats: { value: Format; label: string; description: string }[] = [
    { value: 'vikunja', label: 'Vikunja JSON', description: 'Exported JSON from Vikunja' },
    { value: 'todoist', label: 'Todoist CSV', description: 'File exported from Todoist settings' },
    { value: 'csv',     label: 'Generic CSV', description: 'title,project,due_date columns' },
];


export default function ImportPage() {
    const [format, setFormat] = useState<Format>('vikunja');
    const [file, setFile] = useState<File | null>(null);
	
	return (
        <div className="space-y-8 max-w-2xl">
            <div>
                <h1 className="text-2xl font-bold">Import from Other Services</h1>
                <p className="text-sm text-muted-foreground mt-1">Bring your tasks and projects from another service.</p>
            </div>
            
            <div className="flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-5">
                <AlertCircle className="h-5 w-5 text-amber-400 mt-0.5 flex-shrink-0" />
                <div>
                    <p className="font-semibold text-amber-300 text-sm">Import processing coming soon</p>
                    <p className="text-sm text-muted-foreground mt-1">This feature is not yet implemented. File selection is for demonstration purposes only.</p>
                </div>
            </div>

            <section className="rounded-xl border border-border p-6 space-y-6 opacity-50 cursor-not-allowed">
                <div className="space-y-2">
                    <span className="text-sm font-medium">Source Format</span>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        {formats.map(f => (
                            <button key={f.value} disabled className="flex flex-col gap-1 rounded-lg border p-3 text-left transition-colors">
                                <span className="text-sm font-medium">{f.label}</span>
                                <span className="text-xs">{f.description}</span>
                            </button>
                        ))}
                    </div>
                </div>

                <div className="space-y-2">
                    <label className="text-sm font-medium" htmlFor="import-file">Upload File</label>
                    <label htmlFor="import-file" className="flex flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed border-border p-10">
                        <Upload className="h-8 w-8 text-muted-foreground" />
                        <span className="text-sm text-muted-foreground">Drop your file here, or <span className="text-primary font-medium">browse</span></span>
                        <input id="import-file" type="file" className="sr-only" disabled />
                    </label>
                </div>

                <Button disabled>Import</Button>
            </section>
        </div>
    );
}
