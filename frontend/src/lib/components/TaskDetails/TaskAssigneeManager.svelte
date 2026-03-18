<script lang="ts">
  import { Button } from '$lib/components/ui/button';
  import { Badge } from '$lib/components/ui/badge';
  import * as Popover from '$lib/components/ui/popover/index.js';
  import { UserPlus, X, User } from 'lucide-svelte';

  let { taskAssignees = [], allUsers = [], onAdd, onRemove }: {
    taskAssignees?: any[],
    allUsers?: any[],
    onAdd?: (detail: { userId: number }) => void,
    onRemove?: (detail: { userId: number }) => void
  } = $props();
  
  let open = $state(false);

  function isUserAssigned(user: any) {
    return taskAssignees.some(u => u.id === user.id || u.user_id === user.id);
  }

  function toggleAssignee(user: any) {
    if (isUserAssigned(user)) {
      if (onRemove) onRemove({ userId: user.id });
    } else {
      if (onAdd) onAdd({ userId: user.id });
    }
  }

  function removeAssignee(user: any, e: MouseEvent) {
    e.stopPropagation();
    const userId = user.id || user.user_id;
    if (onRemove) onRemove({ userId });
  }

  function getUsername(user: any) {
    if (user.username) return user.username;
    // Try to find the full user object from allUsers if we only have task_assignee object
    const fullUser = allUsers.find(u => u.id === user.user_id);
    return fullUser ? fullUser.username : 'Unknown User';
  }
</script>

<div class="flex items-start justify-between text-sm">
  <span class="text-muted-foreground w-24 pt-2">Assignees</span>
  
  <div class="flex flex-col gap-2 flex-1">
    <div class="flex flex-wrap gap-1">
      {#each taskAssignees as assignee}
        <Badge variant="secondary" class="flex items-center gap-1 font-normal py-1 pr-1">
          <User class="h-3 w-3 mr-1" />
          {getUsername(assignee)}
          <button 
            class="ml-1 hover:bg-muted-foreground/20 rounded-full p-0.5 focus:outline-none" 
            onclick={(e) => removeAssignee(assignee, e)}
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
              <UserPlus class="mr-1 h-3 w-3" /> Assign
            </Button>
          {/snippet}
        </Popover.Trigger>
        <Popover.Content class="w-[200px] p-2" align="start">
          <div class="space-y-2">
            <h4 class="font-medium text-sm text-muted-foreground mb-2">Assign to...</h4>
            <div class="flex flex-col gap-1 max-h-[200px] overflow-y-auto">
              {#each allUsers as user}
                <button
                  class="flex items-center gap-2 px-2 py-1.5 rounded-sm hover:bg-accent text-left text-sm transition-colors"
                  onclick={() => toggleAssignee(user)}
                >
                  <div class="bg-primary/10 text-primary h-6 w-6 rounded-full flex items-center justify-center shrink-0 text-xs font-medium">
                    {user.username.charAt(0).toUpperCase()}
                  </div>
                  <div class="flex flex-col flex-1 truncate">
                    <span>{user.username}</span>
                    {#if user.email}
                      <span class="text-[10px] text-muted-foreground truncate">{user.email}</span>
                    {/if}
                  </div>
                  {#if isUserAssigned(user)}
                    <span class="text-xs">✓</span>
                  {/if}
                </button>
              {/each}
              {#if allUsers.length === 0}
                <span class="text-xs text-muted-foreground text-center py-2">No users found</span>
              {/if}
            </div>
          </div>
        </Popover.Content>
      </Popover.Root>
    </div>
  </div>
</div>
