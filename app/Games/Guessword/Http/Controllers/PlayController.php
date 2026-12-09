<?php

declare(strict_types=1);

namespace App\Games\Guessword\Http\Controllers;

use App\Games\Guessword\Services\WebTicket;
use App\Http\Controllers\Controller;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/** The browser game's ticket: who plays (member or guest) and the engine websocket's address. */
class PlayController extends Controller
{
    public function ticket(Request $request, WebTicket $tickets): JsonResponse
    {
        if (! $tickets->enabled()) {
            return response()->json(['error' => 'unavailable'], 503);
        }

        return response()->json($tickets->issue($request) + [
            'ws' => $this->wsUrl($request),
        ])->header('Cache-Control', 'no-store');
    }

    /** wss://<this host><engine public path>/web/ws — the host is the request's own, never a literal */
    private function wsUrl(Request $request): string
    {
        $scheme = $request->isSecure() ? 'wss' : 'ws';

        return $scheme.'://'.$request->getHttpHost().rtrim((string) config('guessword.public_path'), '/').'/web/ws';
    }
}
