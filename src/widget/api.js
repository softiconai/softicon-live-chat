import { store } from './storage';

// The visitor REST routes. No cookie or nonce: the X-ALLC-Client header plus our own token.
export const createApi = ( rest ) => {
	// body: an object goes as JSON, FormData as it is (a file); blob: the answer is a file, not JSON
	const call = async ( path, body, blob ) => {
		const headers = { 'X-ALLC-Client': '1' };
		const token = store.token();
		const form = body instanceof window.FormData;
		if ( token ) {
			headers[ 'X-ALLC-Token' ] = token;
		}
		if ( body && ! form ) {
			headers[ 'Content-Type' ] = 'application/json';
		}
		const res = await fetch( rest + path, {
			method: body ? 'POST' : 'GET',
			headers,
			body: body && ! form ? JSON.stringify( body ) : body,
			credentials: 'same-origin',
			cache: 'no-store',
		} );
		if ( blob && res.ok ) {
			return res.blob();
		}
		let data = null;
		try {
			data = await res.json();
		} catch ( e ) {}
		if ( ! res.ok ) {
			const error = new Error( ( data && data.message ) || 'error' );
			error.status = res.status;
			error.code = data && data.code;
			error.field = data && data.data && data.data.field;
			throw error;
		}
		return data;
	};

	return {
		// POST: the answer names a logged-in visitor, and no CDN caches a POST
		status: () => call( 'status', {} ),
		start: ( body ) => call( 'start', body ),
		sync: ( body ) => call( 'sync', body ),
		send: ( body ) => call( 'send', body ),
		typing: () => call( 'typing', {} ),
		rate: ( body ) => call( 'rate', body ),
		end: ( body ) => call( 'end', body ),
		upload: ( file, after ) => {
			const data = new window.FormData();
			data.append( 'file', file );
			data.append( 'after', String( after ) );
			return call( 'upload', data );
		},
		file: ( id ) => call( 'file', { id }, true ),
	};
};
