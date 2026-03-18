<script lang="ts">
  import { Button } from '$lib/components/ui/button';
  import { Badge } from '$lib/components/ui/badge';
  import * as Popover from '$lib/components/ui/popover/index.js';
  import { Tag, Plus, X } from 'lucide-svelte';

  let { taskLabels = [], allLabels = [], onAdd, onRemove }: {
    taskLabels?: any[],
    allLabels?: any[],
    onAdd?: (detail: { labelId: number }) => void,
    onRemove?: (detail: { labelId: number }) => void
  } = $props();
  
  let open = $state(false);

  function isLabelSelected(label: any) {
    return taskLabels.some(l => l.id === label.id);
  }

  function toggleLabel(label: any) {
    if (isLabelSelected(label)) {
      if (onRemove) onRemove({ labelId: label.id });
    } else {
      if (onAdd) onAdd({ labelId: label.id });
    }
  }

  function removeLabel(label: any, e: MouseEvent) {
    e.stopPropagation();
    if (onRemove) onRemove({ labelId: label.id });
  }
</script>

<div class="flex items-start justify-between text-sm">
  <span class="text-muted-foreground w-24 pt-2">Labels</span>
  
  <div class="flex flex-col gap-2 flex-1">
    <div class="flex flex-wrap gap-1">
      {#each taskLabels as label}
        <Badge
          variant="outline"
          class="flex items-center gap-1 font-normal py-1 border-opacity-50"
          style={label.hex_color ? `background-color: ${label.hex_color}20; color: ${label.hex_color}; border-color: ${label.hex_color}` : ''}
        >
          {label.title}
          <button 
            class="ml-1 hover:bg-black/10 dark:hover:bg-white/10 rounded-full p-0.5 focus:outline-none" 
            onclick={(e) => removeLabel(label, e)}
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
              <Plus class="mr-1 h-3 w-3" /> Add label
            </Button>
          {/snippet}
        </Popover.Trigger>
        <Popover.Content class="w-[200px] p-2" align="start">
          <div class="space-y-2">
            <h4 class="font-medium text-sm text-muted-foreground mb-2">Select Labels</h4>
            <div class="flex flex-col gap-1 max-h-[200px] overflow-y-auto">
              {#each allLabels as label}
                <button
                  class="flex items-center gap-2 px-2 py-1.5 rounded-sm hover:bg-accent text-left text-sm transition-colors"
                  onclick={() => toggleLabel(label)}
                >
                  <div 
                    class="h-3 w-3 rounded-full shrink-0" 
                    style={label.hex_color ? `background-color: ${label.hex_color}` : 'background-color: currentColor; opacity: 0.2'}
                  ></div>
                  <span class="flex-1 truncate">{label.title}</span>
                  {#if isLabelSelected(label)}
                    <span class="text-xs">✓</span>
                  {/if}
                </button>
              {/each}
              {#if allLabels.length === 0}
                <span class="text-xs text-muted-foreground text-center py-2">No labels found</span>
              {/if}
            </div>
          </div>
        </Popover.Content>
      </Popover.Root>
    </div>
  </div>
</div>
