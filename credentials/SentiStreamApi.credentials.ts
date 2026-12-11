import type {
	IAuthenticateGeneric,
	Icon,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class SentiStreamApi implements ICredentialType {
	name = 'sentiStreamApi';

	displayName = 'SentiStream API';

	icon: Icon = {
		light: 'file:../nodes/SentiStream/sentistream.svg',
		dark: 'file:../nodes/SentiStream/sentistream.dark.svg',
	};

	documentationUrl = 'https://sentistream.dev/docs';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			description: 'Create the key on your SentiStream account page',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				'X-API-Key': '={{$credentials.apiKey}}',
			},
		},
	};

	// GET /usage needs a valid key and returns the quota of the key.
	test: ICredentialTestRequest = {
		request: {
			baseURL: 'https://api.sentistream.dev/v1',
			url: '/usage',
			method: 'GET',
		},
	};
}
