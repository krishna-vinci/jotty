<script lang="ts">
  import { Button } from '$lib/components/ui/button';
  import { Badge } from '$lib/components/ui/badge';
  import * as Popover from '$lib/components/ui/popover/index.js';
  import { Bell, Plus, X } from 'lucide-svelte';
  import { format } from 'date-fns';

  let { reminders = [], onAdd, onRemove }: {
    reminders?: any[],
    onAdd?: (detail: { reminder: string }) => void,
    onRemove?: (detail: { reminderId: number }) => void
  } = $props();
  
  let open = $state(false);
  // Use a string to represent the datetime-local input
  let newReminderDate = $state('');

  function removeReminder(reminder: any, e: MouseEvent) {
    e.stopPropagation();
    if (onRemove) onRemove({ reminderId: reminder.id });
  }

  function addReminder() {
    if (!newReminderDate) return;
    
    // The input provides local time, we convert it to ISO
    const dateObj = new Date(newReminderDate);
    if (onAdd) onAdd({ reminder: dateObj.toISOString() });
    
    newReminderDate = '';
    open = false;
  }
</script>

<div class="flex items-start justify-between text-sm">
  <span class="text-muted-foreground w-24 pt-2">Reminders</span>
  
  <div class="flex flex-col gap-2 flex-1">
    <div class="flex flex-wrap gap-1">
      {#each reminders as reminder}
        <Badge variant="outline" class="flex items-center gap-1 font-normal py-1 pr-1 border-dashed">
          <Bell class="h-3 w-3 mr-1 text-muted-foreground" />
          {format(new Date(reminder.reminder), "PP p")}
          <button 
            class="ml-1 hover:bg-muted-foreground/20 rounded-full p-0.5 focus:outline-none" 
            onclick={(e) => removeReminder(reminder, e)}
          >
            <X class="h-3 w-3" />
          </button>
        </Badge>
      {/each}
      
      <Popover.Root bind:open>
        <Popover.Trigger>
          {#snippet child({ props })}
            <Button
              variant="outline"
              size="sm"
              class="h-7 text-xs border-dashed"
              {...props}
            >
              <Plus class="mr-1 h-3 w-3" /> Add reminder
            </Button>
          {/snippet}
        </Popover.Trigger>
        <Popover.Content class="w-auto p-4" align="start">
          <div class="space-y-4">
            <h4 class="font-medium text-sm text-muted-foreground">Pick a time</h4>
            <div class="flex flex-col gap-3">
              <input 
                type="datetime-local" 
                bind:value={newReminderDate}
                class="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
              />
              <Button size="sm" onclick={addReminder} disabled={!newReminderDate}>
                Add Reminder
              </Button>
            </div>
          </div>
        </Popover.Content>
      </Popover.Root>
    </div>
  </div>
</div>
