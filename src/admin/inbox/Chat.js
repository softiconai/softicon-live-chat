import { useState, useRef, useEffect, useLayoutEffect } from '@wordpress/element';
import apiFetch from '@wordpress/api-fetch';
import { __, sprintf } from '@wordpress/i18n';
import { Button, CheckboxControl, Dashicon, Dropdown, MenuGroup, MenuItem } from '@wordpress/components';
import { clockTime, fullTime, ago, visitorName, initials, hue } from '../utils';

const data = window.allcData || {};
const NS = '/softicon-live-chat/v1';
const URL_RE = /\b((?:https?:\/\/|www\.)[^\s<>"']+[^\s<>"'.,;:!?)\]])/gi;

const ATTACH = 'M16.5 6v11.5c0 2.21-1.79 4-4 4s-4-1.79-4-4V5c0-1.38 1.12-2.5 2.5-2.5s2.5 1.12 2.5 2.5v10.5c0 .55-.45 1-1 1s-1-.45-1-1V6H10v9.5c0 1.38 1.12 2.5 2.5 2.5s2.5-1.12 2.5-2.5V5c0-2.21-1.79-4-4-4S7 2.79 7 5v12.5c0 3.04 2.46 5.5 5.5 5.5s5.5-2.46 5.5-5.5V6h-1.5z';
const FILE_RE = /\.(jpe?g|png|webp|pdf)$/i;
const TYPES = [ 'image/jpeg', 'image/png', 'image/webp', 'application/pdf' ];
const sizeText = ( bytes ) => {
	const mb = bytes >= 1048576;
	const n = mb ? bytes / 1048576 : Math.max( 1, Math.round( bytes / 1024 ) );
	try {
		return new Intl.NumberFormat( data.locale || undefined, { style: 'unit', unit: mb ? 'megabyte' : 'kilobyte', maximumFractionDigits: 1 } ).format( n );
	} catch ( e ) {
		return `${ mb ? n.toFixed( 1 ) : n } ${ mb ? 'MB' : 'KB' }`;
	}
};

// chat files come only through the REST route (it checks the capability), as blob: URLs kept for the open chat
// (the Chat component is keyed by the chat, and frees them when another chat opens)
const fileUrl = ( blobs, id ) => {
	if ( ! blobs.has( id ) ) {
		const promise = apiFetch( { path: `${ NS }/agent/files/${ id }`, parse: false } )
			.then( ( res ) => res.blob() )
			.then( ( blob ) => {
				// only the four types the server sends: a proxy's HTML page must never become a blob: URL of this site
				if ( ! TYPES.includes( blob.type ) ) {
					throw new Error( 'type' );
				}
				return URL.createObjectURL( blob );
			} );
		promise.catch( () => blobs.delete( id ) );
		blobs.set( id, promise );
	}
	return blobs.get( id );
};

function FileView( { m, blobs } ) {
	const [ url, setUrl ] = useState( '' );
	const [ failed, setFailed ] = useState( false );
	const link = useRef();
	const image = m.file.kind === 'image';

	useEffect( () => {
		let live = true;
		if ( image ) {
			fileUrl( blobs, m.id ).then( ( u ) => live && setUrl( u ) ).catch( () => live && setFailed( true ) );
		}
		return () => {
			live = false;
		};
	}, [ m.id, image, blobs ] );

	if ( image ) {
		const scale = m.file.w && m.file.h ? Math.min( 1, 280 / m.file.w, 280 / m.file.h ) : 0;
		const size = scale ? { width: Math.round( m.file.w * scale ), height: Math.round( m.file.h * scale ) } : { width: 160, height: 120 };
		return (
			<a className="allcFileImg" href={ url || undefined } target="_blank" rel="noopener noreferrer" title={ m.body }>
				{ url ? <img src={ url } alt={ m.body } { ...size } /> : <span className="allcFileWait" style={ size }>{ failed ? __( 'This file is no longer available.', 'softicon-live-chat' ) : '' }</span> }
			</a>
		);
	}
	// a PDF is fetched on the first click, then the link downloads it
	const open = async ( e ) => {
		if ( url ) {
			return;
		}
		e.preventDefault();
		try {
			setUrl( await fileUrl( blobs, m.id ) );
			window.setTimeout( () => link.current && link.current.click(), 0 );
		} catch ( ex ) {
			setFailed( true );
		}
	};
	return (
		<a ref={ link } className="allcFileDoc" href={ url || '#' } download={ /\.pdf$/i.test( m.body ) ? m.body : 'file.pdf' } onClick={ open }>
			<Dashicon icon="media-document" />
			<span className="allcFileName">{ m.body }</span>
			<span className="allcFileSize">{ failed ? __( 'This file is no longer available.', 'softicon-live-chat' ) : sizeText( m.file.size ) }</span>
		</a>
	);
}

// message text with clickable links; React escapes every text part
const Text = ( { body } ) => {
	const parts = [];
	let last = 0;
	body.replace( URL_RE, ( match, url, offset ) => {
		if ( offset > last ) {
			parts.push( body.slice( last, offset ) );
		}
		parts.push(
			<a key={ offset } href={ url.startsWith( 'www.' ) ? `https://${ url }` : url } target="_blank" rel="noopener noreferrer nofollow">
				{ url }
			</a>
		);
		last = offset + match.length;
		return match;
	} );
	parts.push( body.slice( last ) );
	return <>{ parts }</>;
};

function Message( { m, seen, blobs } ) {
	if ( m.type === 'system' ) {
		return (
			<div className="allcSys">
				{ m.body } <span className="allcMsgTime">{ clockTime( m.time ) }</span>
			</div>
		);
	}
	const mine = m.type === 'agent' || m.type === 'note';
	return (
		<div className={ `allcMsg ${ mine ? 'isMine' : 'isTheirs' } ${ m.type === 'note' ? 'isNote' : '' }` }>
			{ m.type === 'note' && <div className="allcMsgLabel">{ sprintf( /* translators: %s: agent name */ __( 'Note by %s · only agents see this', 'softicon-live-chat' ), m.name || '' ) }</div> }
			{ m.type === 'agent' && m.user !== data.me && <div className="allcMsgLabel">{ m.name }</div> }
			<div className={ `allcBubble ${ m.file ? `isFile ${ m.file.kind === 'image' ? 'isImage' : 'isPdf' }` : '' }` } title={ fullTime( m.time ) }>
				{ m.file ? <FileView m={ m } blobs={ blobs } /> : <Text body={ m.body } /> }
			</div>
			<div className="allcMsgTime">
				{ clockTime( m.time ) }
				{ seen && ` · ${ __( 'Seen', 'softicon-live-chat' ) }` }
			</div>
		</div>
	);
}

export default function Chat( { chat, now, agents, canned, onReply, onUpload, onAction, onBack } ) {
	const [ text, setText ] = useState( '' );
	const [ note, setNote ] = useState( false );
	const [ sending, setSending ] = useState( false );
	const [ uploading, setUploading ] = useState( false );
	const [ fileError, setFileError ] = useState( '' );
	const [ pick, setPick ] = useState( 0 );
	const scroller = useRef();
	const input = useRef();
	const picker = useRef();
	const blobs = useRef( new Map() ).current;

	useEffect(
		() => () => {
			blobs.forEach( ( promise ) => promise.then( ( url ) => URL.revokeObjectURL( url ), () => {} ) );
			blobs.clear();
		},
		[ blobs ]
	);
	const stick = useRef( true );
	const lastTyping = useRef( 0 );

	const messages = chat.messages || [];
	const lastAgent = [ ...messages ].reverse().find( ( m ) => m.type === 'agent' );
	const online = now - chat.active < 60 && chat.status !== 'closed';

	// stay at the bottom while the agent is there; keep the place while they read older messages
	useLayoutEffect( () => {
		const el = scroller.current;
		if ( el && stick.current ) {
			el.scrollTop = el.scrollHeight;
		}
	}, [ messages.length, chat.typing ] );

	useEffect( () => {
		if ( input.current ) {
			input.current.focus();
		}
	}, [] );

	const onScroll = () => {
		const el = scroller.current;
		stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
	};

	// "/" opens the saved replies, filtered by what follows it
	const query = text.startsWith( '/' ) && ! text.includes( ' ' ) && ! text.includes( '\n' ) ? text.slice( 1 ).toLowerCase() : null;
	const matches = query === null ? [] : canned.filter( ( c ) => c.shortcut.includes( query ) || c.text.toLowerCase().includes( query ) ).slice( 0, 8 );

	const applyCanned = ( item ) => {
		setText( item.text );
		setPick( 0 );
		if ( input.current ) {
			input.current.focus();
		}
	};

	const send = async () => {
		const body = text.trim();
		if ( ! body || sending ) {
			return;
		}
		setSending( true );
		stick.current = true;
		try {
			await onReply( body, note );
			setText( '' );
			setNote( false );
		} catch ( e ) {}
		setSending( false );
		if ( input.current ) {
			input.current.focus();
		}
	};

	const onFile = async ( e ) => {
		const file = e.target.files && e.target.files[ 0 ];
		e.target.value = '';
		setFileError( '' );
		if ( ! file ) {
			return;
		}
		if ( ! FILE_RE.test( file.name ) ) {
			setFileError( __( 'Only JPG, PNG, WebP and PDF files can be sent.', 'softicon-live-chat' ) );
			return;
		}
		if ( file.size > ( data.maxUpload || 0 ) ) {
			setFileError( sprintf( /* translators: %s: largest file size, like "5 MB" */ __( 'The file is too big. The limit is %s.', 'softicon-live-chat' ), data.maxUploadText ) );
			return;
		}
		setUploading( true );
		stick.current = true;
		try {
			await onUpload( file );
		} catch ( ex ) {}
		setUploading( false );
	};

	const onKeyDown = ( e ) => {
		if ( matches.length ) {
			if ( e.key === 'ArrowDown' || e.key === 'ArrowUp' ) {
				e.preventDefault();
				setPick( ( p ) => ( p + ( e.key === 'ArrowDown' ? 1 : matches.length - 1 ) ) % matches.length );
				return;
			}
			if ( e.key === 'Enter' || e.key === 'Tab' ) {
				e.preventDefault();
				applyCanned( matches[ Math.min( pick, matches.length - 1 ) ] );
				return;
			}
		}
		if ( e.key === 'Enter' && ! e.shiftKey && ! e.nativeEvent.isComposing ) {
			e.preventDefault();
			send();
		}
	};

	const onChange = ( e ) => {
		setText( e.target.value );
		setPick( 0 );
		if ( ! note && chat.status !== 'closed' && Date.now() - lastTyping.current > 4000 ) {
			lastTyping.current = Date.now();
			apiFetch( { path: `${ NS }/agent/chats/${ chat.id }/typing`, method: 'POST' } ).catch( () => {} );
		}
	};

	const others = agents.filter( ( a ) => a.id !== chat.agent );
	const mineNow = chat.agent === data.me;
	const name = visitorName( chat );

	return (
		<div className="allcChat">
			<div className="allcChatHead">
				<Button className="allcBack" icon="arrow-left-alt2" label={ __( 'Back to the list', 'softicon-live-chat' ) } onClick={ onBack } />
				<span className="allcAvatar" style={ { '--allc-hue': hue( chat.id ) } } aria-hidden="true">
					{ initials( name ) }
					{ online && <span className="allcOnline" /> }
				</span>
				<div className="allcChatWho">
					<div className="allcChatName">{ name }</div>
					<div className="allcChatSub">
						{ chat.status === 'closed' && __( 'Closed', 'softicon-live-chat' ) }
						{ chat.status !== 'closed' && ( online ? __( 'On the site now', 'softicon-live-chat' ) : sprintf( /* translators: %s: time, like "5 min. ago" */ __( 'Last seen %s', 'softicon-live-chat' ), ago( chat.active, now ) ) ) }
						{ chat.agentName && ` · ${ sprintf( /* translators: %s: agent name */ __( 'Agent: %s', 'softicon-live-chat' ), chat.agentName ) }` }
					</div>
				</div>
				<div className="allcChatActions">
					{ chat.status !== 'closed' && ! mineNow && (
						<Button variant="primary" onClick={ () => onAction( 'assign', { agent: 0 } ) }>
							{ chat.status === 'waiting' ? __( 'Take chat', 'softicon-live-chat' ) : __( 'Take over', 'softicon-live-chat' ) }
						</Button>
					) }
					{ chat.status !== 'closed' ? (
						<Button variant="secondary" onClick={ () => onAction( 'close' ) }>
							{ __( 'End chat', 'softicon-live-chat' ) }
						</Button>
					) : (
						<Button variant="secondary" onClick={ () => onAction( 'reopen' ) }>
							{ __( 'Reopen', 'softicon-live-chat' ) }
						</Button>
					) }
					<Dropdown
						popoverProps={ { placement: 'bottom-end' } }
						renderToggle={ ( { isOpen, onToggle } ) => <Button icon="ellipsis" label={ __( 'More', 'softicon-live-chat' ) } onClick={ onToggle } aria-expanded={ isOpen } /> }
						renderContent={ ( { onClose } ) => (
							<>
								{ others.length > 0 && chat.status !== 'closed' && (
									<MenuGroup label={ __( 'Transfer to', 'softicon-live-chat' ) }>
										{ others.map( ( a ) => (
											<MenuItem
												key={ a.id }
												onClick={ () => {
													onAction( 'assign', { agent: a.id } );
													onClose();
												} }
											>
												{ a.name }
												{ a.online ? ` (${ __( 'online', 'softicon-live-chat' ) })` : '' }
											</MenuItem>
										) ) }
									</MenuGroup>
								) }
								{ data.canManage && (
									<MenuGroup>
										<MenuItem
											isDestructive
											onClick={ () => {
												onClose();
												// eslint-disable-next-line no-alert
												if ( window.confirm( __( 'Delete this chat and all its messages? This cannot be undone.', 'softicon-live-chat' ) ) ) {
													onAction( 'delete' );
												}
											} }
										>
											{ __( 'Delete chat', 'softicon-live-chat' ) }
										</MenuItem>
									</MenuGroup>
								) }
							</>
						) }
					/>
				</div>
			</div>

			<div className="allcMessages" ref={ scroller } onScroll={ onScroll } role="log" aria-live="polite">
				{ messages.map( ( m ) => (
					<Message key={ m.id } m={ m } blobs={ blobs } seen={ lastAgent && m.id === lastAgent.id && chat.visitorSeen >= m.id } />
				) ) }
				{ chat.typing && <div className="allcTyping">{ sprintf( /* translators: %s: visitor name */ __( '%s is typing…', 'softicon-live-chat' ), name ) }</div> }
			</div>

			<div className={ `allcComposer ${ note ? 'isNote' : '' }` }>
				{ matches.length > 0 && (
					<ul className="allcCanned" role="listbox" aria-label={ __( 'Saved replies', 'softicon-live-chat' ) }>
						{ matches.map( ( item, i ) => (
							<li key={ item.shortcut } role="option" aria-selected={ i === pick }>
								<button type="button" className={ i === pick ? 'isActive' : '' } onMouseDown={ ( e ) => e.preventDefault() } onClick={ () => applyCanned( item ) }>
									<strong>/{ item.shortcut }</strong> <span>{ item.text }</span>
								</button>
							</li>
						) ) }
					</ul>
				) }
				<textarea
					ref={ input }
					value={ text }
					onChange={ onChange }
					onKeyDown={ onKeyDown }
					rows={ 3 }
					maxLength={ 2000 }
					placeholder={ note ? __( 'Write a note for other agents…', 'softicon-live-chat' ) : __( 'Write a reply… (type / for saved replies)', 'softicon-live-chat' ) }
					aria-label={ note ? __( 'Note', 'softicon-live-chat' ) : __( 'Reply', 'softicon-live-chat' ) }
				/>
				{ fileError && <p className="allcFileError" role="alert">{ fileError }</p> }
				<div className="allcComposerBar">
					<input ref={ picker } type="file" accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf" hidden onChange={ onFile } />
					<Button
						className="allcAttach"
						icon={
							<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
								<path d={ ATTACH } fill="currentColor" />
							</svg>
						}
						label={ ( () => {
							if ( ! data.maxUpload ) {
								return __( 'Files cannot be uploaded on this site right now (no upload space left).', 'softicon-live-chat' );
							}
							return note ? __( 'Files go to the visitor; turn off Private note to send one', 'softicon-live-chat' ) : __( 'Send a photo or PDF', 'softicon-live-chat' );
						} )() }
						showTooltip
						isBusy={ uploading }
						// aria-disabled, not disabled: the button keeps focus and its tooltip says why
						aria-disabled={ note || uploading || ! data.maxUpload }
						onClick={ () => ! note && ! uploading && data.maxUpload && picker.current && picker.current.click() }
					/>
					<CheckboxControl __nextHasNoMarginBottom className="allcNoteToggle" label={ __( 'Private note', 'softicon-live-chat' ) } checked={ note } onChange={ setNote } />
					<span className="allcHint">{ __( 'Enter to send · Shift+Enter for a new line', 'softicon-live-chat' ) }</span>
					<Button variant="primary" onClick={ send } isBusy={ sending } disabled={ ! text.trim() || sending }>
						{ note ? __( 'Add note', 'softicon-live-chat' ) : __( 'Send', 'softicon-live-chat' ) }
					</Button>
				</div>
			</div>
		</div>
	);
}
