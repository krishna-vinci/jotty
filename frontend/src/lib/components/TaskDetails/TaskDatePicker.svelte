<script lang="ts">
  import { Button } from '$lib/components/ui/button';
  import { Calendar } from '$lib/components/ui/calendar/index.js';
  import * as Popover from '$lib/components/ui/popover/index.js';
  import { CalendarIcon, X } from 'lucide-svelte';
  import { cn } from '$lib/utils';
  import { format } from 'date-fns';
  import { type DateValue, getLocalTimeZone, today, parseDate, CalendarDate } from '@internationalized/date';

  let { label, dateStr, onUpdate }: { label: string, dateStr?: string | null, onUpdate?: (detail: { date: string | null }) => void } = $props();

  let dateValue = $state<DateValue | undefined>(dateStr ? parseDate(dateStr.split('T')[0]) : undefined);

  $effect(() => {
    dateValue = dateStr ? parseDate(dateStr.split('T')[0]) : undefined;
  });

  function handleSelect(newDate: DateValue | undefined) {
    if (!newDate) return;
    
    // Convert to ISO string
    const isoStr = newDate.toString() + 'T00:00:00Z'; // Naive conversion for now
    
    if (onUpdate) onUpdate({ date: isoStr });
  }

  function clearDate() {
    dateValue = undefined;
    if (onUpdate) onUpdate({ date: null });
  }
</script>

<div class="flex items-center justify-between text-sm">
  <span class="text-muted-foreground w-24">{label}</span>
  
  <div class="flex items-center gap-2 flex-1">
    <Popover.Root>
      <Popover.Trigger>
        {#snippet child({ props })}
          <Button
            variant="outline"
            class={cn(
              "w-[200px] justify-start text-left font-normal",
              !dateValue && "text-muted-foreground"
            )}
            {...props}
          >
            <CalendarIcon class="mr-2 h-4 w-4" />
            {dateValue ? format(dateValue.toDate(getLocalTimeZone()), "PPP") : "Set date"}
          </Button>
        {/snippet}
      </Popover.Trigger>
      <Popover.Content class="w-auto p-0" align="start">
        <Calendar type="single" bind:value={dateValue as any} onValueChange={(v: any) => handleSelect(v)} />
      </Popover.Content>
    </Popover.Root>
    
    {#if dateValue}
      <Button variant="ghost" size="icon" onclick={() => clearDate()} class="h-8 w-8 text-muted-foreground">
        <X class="h-4 w-4" />
      </Button>
    {/if}
  </div>
</div>
