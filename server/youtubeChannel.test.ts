import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyYoutubeUrl,
  extractFirstVideoId,
  resolveYoutubeChannelToLatestVideo,
} from './youtubeChannel';

test('klasifikasi URL video YouTube', () => {
  assert.deepEqual(classifyYoutubeUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), {
    kind: 'video',
    videoId: 'dQw4w9WgXcQ',
  });
  assert.deepEqual(classifyYoutubeUrl('https://youtu.be/dQw4w9WgXcQ?t=3'), {
    kind: 'video',
    videoId: 'dQw4w9WgXcQ',
  });
  assert.deepEqual(classifyYoutubeUrl('https://www.youtube.com/shorts/dQw4w9WgXcQ'), {
    kind: 'video',
    videoId: 'dQw4w9WgXcQ',
  });
  assert.deepEqual(classifyYoutubeUrl('https://m.youtube.com/live/dQw4w9WgXcQ'), {
    kind: 'video',
    videoId: 'dQw4w9WgXcQ',
  });
});

test('klasifikasi URL channel YouTube', () => {
  assert.deepEqual(classifyYoutubeUrl('https://www.youtube.com/@AIfamily115/'), {
    kind: 'channel',
    channelPath: '/@AIfamily115',
  });
  assert.deepEqual(classifyYoutubeUrl('https://www.youtube.com/@AIfamily115/videos'), {
    kind: 'channel',
    channelPath: '/@AIfamily115',
  });
  // Bentuk persis dari user: host tanpa www, handle huruf kecil, query si=.
  assert.deepEqual(
    classifyYoutubeUrl('https://youtube.com/@aifamily115?si=fwpD_VSu4NOwjRs3'),
    { kind: 'channel', channelPath: '/@aifamily115' }
  );
  const byId = classifyYoutubeUrl(
    'https://www.youtube.com/channel/UC1234567890abcdefghijkl'
  );
  assert.equal(byId.kind, 'channel');
  if (byId.kind === 'channel') assert.equal(byId.channelId, 'UC1234567890abcdefghijkl');
  assert.deepEqual(classifyYoutubeUrl('https://www.youtube.com/c/NamaChannel'), {
    kind: 'channel',
    channelPath: '/c/NamaChannel',
  });
  assert.deepEqual(classifyYoutubeUrl('https://www.youtube.com/user/NamaChannel'), {
    kind: 'channel',
    channelPath: '/user/NamaChannel',
  });
  assert.equal(classifyYoutubeUrl('https://evil.example.com/@x').kind, 'unknown');
  assert.equal(classifyYoutubeUrl('http://www.youtube.com/@x').kind, 'unknown');
});

test('ekstraksi videoId pertama dari fixture HTML dan RSS', () => {
  const html =
    '{"videoId":"aaaaaaaaaaa","title":"terbaru"} ... {"videoId":"bbbbbbbbbbb"}';
  assert.equal(extractFirstVideoId(html), 'aaaaaaaaaaa');
  const rss =
    '<feed><entry><yt:videoId>ccccccccccc</yt:videoId></entry><entry><yt:videoId>ddddddddddd</yt:videoId></entry></feed>';
  assert.equal(extractFirstVideoId(rss), 'ccccccccccc');
  assert.equal(
    extractFirstVideoId('<a href="/watch?v=eeeeeeeeeee">x</a>'),
    'eeeeeeeeeee'
  );
  assert.equal(extractFirstVideoId('tidak ada video di sini'), null);
});

test('URL video tidak berubah dan tidak fetch', async () => {
  let fetched = false;
  const resolved = await resolveYoutubeChannelToLatestVideo(
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    {
      fetcher: async () => {
        fetched = true;
        throw new Error('tidak boleh fetch');
      },
    }
  );
  assert.equal(fetched, false);
  assert.equal(resolved.videoUrl, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
});

test('URL channel @handle diselesaikan jadi video terbaru dari halaman /videos', async () => {
  const seen: string[] = [];
  const resolved = await resolveYoutubeChannelToLatestVideo(
    'https://www.youtube.com/@AIfamily115/',
    {
      fetcher: async (url) => {
        seen.push(url);
        return new Response('{"videoId":"aaaaaaaaaaa"}', { status: 200 });
      },
    }
  );
  assert.deepEqual(seen, ['https://www.youtube.com/@AIfamily115/videos']);
  assert.equal(resolved.videoUrl, 'https://www.youtube.com/watch?v=aaaaaaaaaaa');
  assert.equal(resolved.channelUrl, 'https://www.youtube.com/@AIfamily115');
});

test('URL channel /channel/UC... memakai RSS lebih dulu', async () => {
  const seen: string[] = [];
  const resolved = await resolveYoutubeChannelToLatestVideo(
    'https://www.youtube.com/channel/UC1234567890abcdefghijkl',
    {
      fetcher: async (url) => {
        seen.push(url);
        return new Response('<yt:videoId>ccccccccccc</yt:videoId>', { status: 200 });
      },
    }
  );
  assert.deepEqual(seen, [
    'https://www.youtube.com/feeds/videos.xml?channel_id=UC1234567890abcdefghijkl',
  ]);
  assert.equal(resolved.videoId, 'ccccccccccc');
});

test('gagal menyelesaikan channel = error jelas bahasa Indonesia, bukan 400 mentah', async () => {
  await assert.rejects(
    resolveYoutubeChannelToLatestVideo('https://www.youtube.com/@TidakAda123/', {
      fetcher: async () => new Response('kosong', { status: 404 }),
    }),
    /Tidak bisa menemukan video terbaru dari channel/
  );
  await assert.rejects(
    resolveYoutubeChannelToLatestVideo('https://www.youtube.com/@Kosong123/', {
      fetcher: async () => new Response('halaman tanpa video', { status: 200 }),
    }),
    /video publik/
  );
});
