const getToken = () =>
	typeof localStorage !== 'undefined' ? localStorage.getItem('jotty_token') : null;

function authHeaders(): Record<string, string> {
	const token = getToken();
	return token ? { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } : { 'Content-Type': 'application/json' };
}

export interface RegisterPayload {
	username: string;
	email: string;
	password: string;
}

export interface LoginPayload {
	username: string;
	password: string;
}

export interface LoginResponse {
	token?: string;
	totp_required?: boolean;
	partial_token?: string;
}

export interface UserProfile {
	id: number;
	username: string;
	email: string;
	is_admin: boolean;
}

export interface TOTPStatus {
	enrolled: boolean;
	enabled: boolean;
}

export interface TOTPEnrollResponse {
	url: string;
	secret: string;
}

async function handleResponse<T>(res: Response): Promise<T> {
	if (!res.ok) {
		let detail = res.statusText;
		try {
			const body = await res.json();
			detail = body.detail ?? detail;
		} catch {
			// ignore json parse errors
		}
		throw new Error(detail);
	}
	if (res.status === 204) return undefined as T;
	return res.json();
}

export const authApi = {
	async register(payload: RegisterPayload): Promise<UserProfile> {
		const res = await fetch('/v1/auth/register', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(payload),
		});
		return handleResponse<UserProfile>(res);
	},

	async login(payload: LoginPayload): Promise<LoginResponse> {
		const res = await fetch('/v1/auth/login', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(payload),
		});
		return handleResponse<LoginResponse>(res);
	},

	async loginTotp(partial_token: string, passcode: string): Promise<LoginResponse> {
		const res = await fetch('/v1/auth/login/totp', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ partial_token, passcode }),
		});
		return handleResponse<LoginResponse>(res);
	},

	async me(): Promise<UserProfile> {
		const res = await fetch('/v1/auth/me', { headers: authHeaders() });
		return handleResponse<UserProfile>(res);
	},

	async changePassword(current_password: string, new_password: string): Promise<void> {
		const res = await fetch('/v1/auth/me/password', {
			method: 'PATCH',
			headers: authHeaders(),
			body: JSON.stringify({ current_password, new_password }),
		});
		return handleResponse<void>(res);
	},
};

export const totpApi = {
	async status(): Promise<TOTPStatus> {
		const res = await fetch('/v1/totp', { headers: authHeaders() });
		return handleResponse<TOTPStatus>(res);
	},

	async enroll(): Promise<TOTPEnrollResponse> {
		const res = await fetch('/v1/totp/enroll', { method: 'POST', headers: authHeaders() });
		return handleResponse<TOTPEnrollResponse>(res);
	},

	qrcodeUrl(): string {
		return '/v1/totp/qrcode';
	},

	async enable(passcode: string): Promise<void> {
		const res = await fetch('/v1/totp/enable', {
			method: 'POST',
			headers: authHeaders(),
			body: JSON.stringify({ passcode }),
		});
		return handleResponse<void>(res);
	},

	async disable(): Promise<void> {
		const res = await fetch('/v1/totp/disable', { method: 'DELETE', headers: authHeaders() });
		return handleResponse<void>(res);
	},
};
