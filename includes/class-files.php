<?php
namespace ALLC_Live_Chat;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Files sent in a chat (since 1.1.0): JPG, PNG, WebP and PDF only, checked by their content, kept in
 * uploads/softicon-live-chat/ under a random name. They are never linked: the browser gets them only through the
 * REST routes, which check the visitor's token or the agent's capability. Where .htaccess works the folder also
 * refuses direct visits; elsewhere the 128-bit random name keeps a file out of reach.
 */
class Files {

	const DIR   = 'softicon-live-chat';
	const LIMIT = 5242880; // 5 MB
	const TYPES = array(
		'jpg|jpeg|jpe' => 'image/jpeg',
		'png'          => 'image/png',
		'webp'         => 'image/webp',
		'pdf'          => 'application/pdf',
	);
	const EXT   = array(
		'image/jpeg'      => 'jpg',
		'image/png'       => 'png',
		'image/webp'      => 'webp',
		'application/pdf' => 'pdf',
	);

	public static function enabled() {
		return Settings::get( 'files' ) && self::max_size() > 0;
	}

	// hard limits read from the database, so the disk use has a ceiling whatever the counters say
	public static function per_chat() {
		return (int) apply_filters( 'allc_files_per_chat', 20 );
	}

	public static function total() {
		return (int) apply_filters( 'allc_files_total', 1000 );
	}

	// 5 MB, or less when PHP accepts less
	public static function max_size() {
		$max = (int) wp_max_upload_size();
		// post_max_size = 0 means no limit, and makes core answer 0; on a network 0 means the quota is full
		if ( $max <= 0 && ! is_multisite() ) {
			$max = self::LIMIT;
		}
		return (int) min( self::LIMIT, $max );
	}

	private static function error( $code, $message, $status = 400 ) {
		return new \WP_Error( $code, $message, array( 'status' => $status ) );
	}

	private static function base() {
		$uploads = wp_upload_dir( null, false );
		return trailingslashit( $uploads['basedir'] ) . self::DIR;
	}

	private static function filesystem() {
		global $wp_filesystem;
		require_once ABSPATH . 'wp-admin/includes/file.php';
		// the direct method, tested on the uploads folder itself (not wp-content, and without owner matching):
		// an FTP login cannot be asked for in a chat
		$base = wp_upload_dir( null, false )['basedir'];
		if ( 'direct' !== get_filesystem_method( array(), $base, true ) || ! WP_Filesystem( false, $base, true ) || ! $wp_filesystem ) {
			return null;
		}
		return $wp_filesystem;
	}

	// the folder, made on first use with the files that close it
	private static function dir() {
		$dir = self::base();
		if ( file_exists( $dir . '/index.php' ) && file_exists( $dir . '/.htaccess' ) && file_exists( $dir . '/web.config' ) ) {
			return $dir;
		}
		$fs = self::filesystem();
		if ( ! $fs || ! wp_mkdir_p( $dir ) ) {
			return self::error( 'allc_file_dir', __( 'The file could not be saved.', 'softicon-live-chat' ), 500 );
		}
		// Apache reads .htaccess, IIS web.config; on nginx the random names keep files out of reach (readme FAQ)
		$guards = array(
			'index.php'  => "<?php\n// Silence is golden.\n",
			'web.config' => "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<configuration>\n\t<system.webServer>\n\t\t<authorization>\n\t\t\t<deny users=\"*\" />\n\t\t</authorization>\n\t</system.webServer>\n</configuration>\n",
			'.htaccess'  => "# Chat files open only through the chat, never directly\n<IfModule mod_authz_core.c>\n\tRequire all denied\n</IfModule>\n<IfModule !mod_authz_core.c>\n\tOrder deny,allow\n\tDeny from all\n</IfModule>\n",
		);
		foreach ( $guards as $name => $content ) {
			if ( ! $fs->put_contents( $dir . '/' . $name, $content, FS_CHMOD_FILE ) ) {
				return self::error( 'allc_file_dir', __( 'The file could not be saved.', 'softicon-live-chat' ), 500 );
			}
		}
		return $dir;
	}

	/**
	 * Checks and stores one uploaded file ($_FILES entry). Returns the attachment (random name, type, size and,
	 * for an image, its width and height) or a WP_Error.
	 */
	public static function save( $file ) {
		if ( ! is_array( $file ) || ! isset( $file['tmp_name'], $file['name'], $file['size'], $file['error'] ) || ! is_string( $file['name'] ) ) {
			return self::error( 'allc_file_none', __( 'Please choose a file.', 'softicon-live-chat' ) );
		}
		$too_big = self::error(
			'allc_file_size',
			/* translators: %s: largest file size, like "5 MB" */
			sprintf( __( 'The file is too big. The limit is %s.', 'softicon-live-chat' ), size_format( self::max_size() ) ),
			413
		);
		if ( in_array( (int) $file['error'], array( UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE ), true ) || (int) $file['size'] > self::max_size() ) {
			return $too_big;
		}
		if ( UPLOAD_ERR_OK !== (int) $file['error'] || (int) $file['size'] <= 0 ) {
			return self::error( 'allc_file_failed', __( 'The file could not be sent. Please try again.', 'softicon-live-chat' ) );
		}

		$wrong = self::error( 'allc_file_type', __( 'Only JPG, PNG, WebP and PDF files can be sent.', 'softicon-live-chat' ), 415 );
		// by content, not by name: an image must be the image its name says (or WordPress corrects it), a PDF a PDF
		$check = wp_check_filetype_and_ext( $file['tmp_name'], $file['name'], self::TYPES );
		$type  = is_string( $check['type'] ) ? $check['type'] : '';
		if ( ! isset( self::EXT[ $type ] ) ) {
			return $wrong;
		}
		$image = null;
		if ( 'application/pdf' === $type ) {
			// core lets a zip or unknown bytes pass as PDF, and checks nothing without fileinfo
			// phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents -- the first 5 bytes of the uploaded temp file
			if ( '%PDF-' !== file_get_contents( $file['tmp_name'], false, null, 0, 5 ) ) {
				return $wrong;
			}
		} else {
			$image = wp_getimagesize( $file['tmp_name'] );
			// a few MB can claim 30000×30000 pixels and crash the tab that shows it
			if ( ! $image || empty( $image[0] ) || empty( $image[1] ) || $image[0] > 10000 || $image[1] > 10000 || $image[0] * $image[1] > 40000000 ) {
				return $wrong;
			}
		}

		$dir = self::dir();
		if ( is_wp_error( $dir ) ) {
			return $dir;
		}
		$name  = bin2hex( random_bytes( 16 ) ) . '.' . self::EXT[ $type ];
		$place = function ( $uploads ) use ( $dir ) {
			$uploads['path']   = $dir;
			$uploads['subdir'] = '/' . self::DIR;
			$uploads['url']    = trailingslashit( $uploads['baseurl'] ) . self::DIR;
			$uploads['error']  = false;
			return $uploads;
		};
		require_once ABSPATH . 'wp-admin/includes/file.php';
		add_filter( 'upload_dir', $place );
		$moved = wp_handle_upload(
			$file,
			array(
				'test_form'                => false,
				'mimes'                    => self::TYPES,
				'unique_filename_callback' => function () use ( $name ) {
					return $name;
				},
			)
		);
		remove_filter( 'upload_dir', $place );

		if ( ! is_array( $moved ) || ! empty( $moved['error'] ) || empty( $moved['file'] ) ) {
			return self::error( 'allc_file_failed', __( 'The file could not be sent. Please try again.', 'softicon-live-chat' ) );
		}
		// another plugin's upload filter must not have moved or renamed it
		if ( wp_normalize_path( $moved['file'] ) !== wp_normalize_path( $dir . '/' . $name ) ) {
			wp_delete_file( $moved['file'] );
			return self::error( 'allc_file_failed', __( 'The file could not be sent. Please try again.', 'softicon-live-chat' ) );
		}

		$out = array(
			'f' => $name,
			'm' => $type,
			's' => (int) filesize( $dir . '/' . $name ),
		);
		if ( $image ) {
			$out['w'] = (int) $image[0];
			$out['h'] = (int) $image[1];
		}
		return $out;
	}

	// the name people see: the sender's own name, cut short, always ending in what the file really is
	// (a name cut at 120 characters could otherwise end in .hta or .jar, and the inbox downloads under this name)
	public static function label( $name, array $attachment ) {
		$stem = preg_replace( '/\.[^.]*$/', '', sanitize_text_field( wp_basename( (string) $name ) ) );
		$stem = trim( mb_substr( (string) $stem, 0, 100 ), ' .' );
		return ( '' !== $stem ? $stem : 'file' ) . '.' . self::EXT[ $attachment['m'] ];
	}

	// the stored JSON, checked; null when the message has no file
	public static function decode( $json ) {
		$att = $json ? json_decode( (string) $json, true ) : null;
		if ( ! is_array( $att ) || ! isset( $att['f'], $att['m'] ) || ! isset( self::EXT[ $att['m'] ] ) || ! preg_match( '/^[a-f0-9]{32}\.(jpg|png|webp|pdf)$/D', (string) $att['f'] ) ) {
			return null;
		}
		return $att;
	}

	// what the widget and the inbox get: never the stored name
	public static function out( array $att ) {
		$out = array(
			'kind' => 'application/pdf' === $att['m'] ? 'pdf' : 'image',
			'size' => (int) ( $att['s'] ?? 0 ),
		);
		if ( ! empty( $att['w'] ) && ! empty( $att['h'] ) ) {
			$out['w'] = (int) $att['w'];
			$out['h'] = (int) $att['h'];
		}
		return $out;
	}

	// with any copies an image plugin made next to it (name.jpg.webp and the like)
	public static function delete( array $att ) {
		foreach ( (array) glob( self::base() . '/' . substr( $att['f'], 0, 32 ) . '*' ) as $path ) {
			if ( $path && is_file( $path ) ) {
				wp_delete_file( $path );
			}
		}
	}

	// sends the file of a message and ends the request; the route checked who may see it
	public static function serve( $message ) {
		$att  = $message ? self::decode( $message->attachment ) : null;
		$path = $att ? self::base() . '/' . $att['f'] : '';
		if ( ! $att || ! is_readable( $path ) ) {
			return self::error( 'allc_file_missing', __( 'This file is no longer available.', 'softicon-live-chat' ), 404 );
		}
		// a fixed number of times, like core's wp_ob_end_flush_all(): a buffer that cannot be removed must not loop
		$levels = ob_get_level();
		for ( $i = 0; $i < $levels; $i++ ) {
			ob_end_clean();
		}
		header( 'Content-Type: ' . $att['m'] );
		header( 'Content-Length: ' . filesize( $path ) );
		header( 'Content-Disposition: attachment; filename="file.' . self::EXT[ $att['m'] ] . '"' );
		header( 'X-Content-Type-Options: nosniff' );
		header( "Content-Security-Policy: default-src 'none'; sandbox" );
		header( 'Cache-Control: no-store, private' );
		readfile( $path ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_readfile -- streams a file of ours, checked above, without loading it into memory
		exit;
	}

	// uninstall: the whole folder
	public static function delete_all() {
		$dir = self::base();
		if ( ! is_dir( $dir ) ) {
			return;
		}
		$fs = self::filesystem();
		if ( $fs ) {
			$fs->rmdir( $dir, true );
			return;
		}
		foreach ( array_merge( (array) glob( $dir . '/*' ), array( $dir . '/.htaccess' ) ) as $path ) {
			if ( $path && is_file( $path ) ) {
				wp_delete_file( $path );
			}
		}
	}
}
