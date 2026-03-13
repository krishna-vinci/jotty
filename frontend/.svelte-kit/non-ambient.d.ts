
// this file is generated — do not edit it


declare module "svelte/elements" {
	export interface HTMLAttributes<T> {
		'data-sveltekit-keepfocus'?: true | '' | 'off' | undefined | null;
		'data-sveltekit-noscroll'?: true | '' | 'off' | undefined | null;
		'data-sveltekit-preload-code'?:
			| true
			| ''
			| 'eager'
			| 'viewport'
			| 'hover'
			| 'tap'
			| 'off'
			| undefined
			| null;
		'data-sveltekit-preload-data'?: true | '' | 'hover' | 'tap' | 'off' | undefined | null;
		'data-sveltekit-reload'?: true | '' | 'off' | undefined | null;
		'data-sveltekit-replacestate'?: true | '' | 'off' | undefined | null;
	}
}

export {};


declare module "$app/types" {
	export interface AppTypes {
		RouteId(): "/" | "/login" | "/login/totp" | "/overview" | "/projects" | "/projects/favorites" | "/projects/[id]" | "/register" | "/settings" | "/settings/export" | "/settings/general" | "/settings/import" | "/settings/security";
		RouteParams(): {
			"/projects/[id]": { id: string }
		};
		LayoutParams(): {
			"/": { id?: string };
			"/login": Record<string, never>;
			"/login/totp": Record<string, never>;
			"/overview": Record<string, never>;
			"/projects": { id?: string };
			"/projects/favorites": Record<string, never>;
			"/projects/[id]": { id: string };
			"/register": Record<string, never>;
			"/settings": Record<string, never>;
			"/settings/export": Record<string, never>;
			"/settings/general": Record<string, never>;
			"/settings/import": Record<string, never>;
			"/settings/security": Record<string, never>
		};
		Pathname(): "/" | "/login" | "/login/" | "/login/totp" | "/login/totp/" | "/overview" | "/overview/" | "/projects" | "/projects/" | "/projects/favorites" | "/projects/favorites/" | `/projects/${string}` & {} | `/projects/${string}/` & {} | "/register" | "/register/" | "/settings" | "/settings/" | "/settings/export" | "/settings/export/" | "/settings/general" | "/settings/general/" | "/settings/import" | "/settings/import/" | "/settings/security" | "/settings/security/";
		ResolvedPathname(): `${"" | `/${string}`}${ReturnType<AppTypes['Pathname']>}`;
		Asset(): "/robots.txt" | string & {};
	}
}