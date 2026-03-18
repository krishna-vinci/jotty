<script lang="ts">
  import { Textarea } from '$lib/components/ui/textarea';
  import { Button } from '$lib/components/ui/button';
  import { FileText, X, Check } from 'lucide-svelte';

  let { description, onUpdate }: { description?: string, onUpdate?: (detail: { description: string }) => void } = $props();

  let isEditing = $state(false);
  let editedDescription = $state(description || '');

  $effect(() => {
    if (!isEditing) {
      editedDescription = description || '';
    }
  });

  function save() {
    isEditing = false;
    if (editedDescription !== description) {
      if (onUpdate) onUpdate({ description: editedDescription });
    }
  }

  function cancel() {
    isEditing = false;
    editedDescription = description || '';
  }
</script>

<div class="space-y-2 mt-4">
  <div class="flex items-center gap-2 text-muted-foreground mb-1">
    <FileText class="h-4 w-4" />
    <span class="text-sm font-medium">Description</span>
  </div>

  {#if isEditing}
    <div class="space-y-2">
      <Textarea
        bind:value={editedDescription}
        placeholder="Add a more detailed description..."
        class="min-h-[100px] resize-y"
        autofocus
      />
      <div class="flex gap-2 justify-end">
        <Button variant="ghost" size="sm" onclick={() => cancel()}>
          <X class="h-4 w-4 mr-1" /> Cancel
        </Button>
        <Button variant="default" size="sm" onclick={() => save()}>
          <Check class="h-4 w-4 mr-1" /> Save
        </Button>
      </div>
    </div>
  {:else}
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="text-sm min-h-[60px] cursor-text rounded-md border border-transparent hover:bg-muted/50 p-3 text-muted-foreground whitespace-pre-wrap transition-colors"
      onclick={() => (isEditing = true)}
    >
      {#if description}
        <span class="text-foreground">{description}</span>
      {:else}
        Add a more detailed description...
      {/if}
    </div>
  {/if}
</div>
