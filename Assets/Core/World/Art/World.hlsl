// Shared lighting for the World shaders. WorldLook sets the face and cast shadow directions and tints.
#ifndef PIXEL_WORLD_INCLUDED
#define PIXEL_WORLD_INCLUDED

TEXTURE2D(_PixelShadowMap);    // baked terrain shadows on tile tops, 16 texels per tile
TEXTURE2D(_PixelLevelMap);     // per tile: level on the low side (r) and TileSlope (g), or 255 in g for sea
TEXTURE2D(_PixelHeightMap);    // the ground's height in levels, 16 texels per tile
TEXTURE2D(_PixelOccluderMap);  // proxy bottom (r) and top (g) height, 16 texels per tile
float4 _PixelShadowMarch;      // xy: shadow reach per level, z: highest point, w: march step in levels
float4 _PixelSunDirection;     // direction towards the light that shades faces; shadows follow _PixelShadowMarch
half4 _PixelAwayTint;          // faces turned away from the sun
half4 _PixelShadowTint;        // tops inside a cast shadow
half4 _PixelDaylight;          // rgb: the time of day's colour; a: how much it applies (0 outside play)
float4 _WorldOrigin;      // xy: world position of the maps' south-west corner

// Local lights (PixelLight), those nearest the camera.
#define PIXEL_MAX_LIGHTS 32
float4 _PixelLightPositions[PIXEL_MAX_LIGHTS]; // xyz: where it shines from (height along -z); w: radius in tiles
half4 _PixelLightColors[PIXEL_MAX_LIGHTS];
float _PixelLightCount;

#define PIXEL_LIGHT_BANDS 4
#define PIXEL_LIGHT_NOISE 0.08   // How far band edges fray, as a share of the radius.
#define PIXEL_LIGHT_FLICKER 0.16 // Deepest dip in strength.
#define PIXEL_LIGHT_FLICKER_RATE 12
#define PIXEL_LIGHT_PULSE 0.04   // How far the radius breathes, as a share of it.
#define PIXEL_LIGHT_PULSE_SPEED 2

float PixelLightHash(float2 p)
{
    return frac(sin(dot(p, float2(127.1, 311.7))) * 43758.5453);
}

// The local light falling on a point: hard bands per light, from full at the source down to a quarter at its radius.
// The band edges fray with a fixed noise on the world's pixels; each light flickers in quick steps and its radius
// slowly breathes, out of step with the other lights.
half3 PixelLocalLight(float3 positionWS)
{
    half3 light = 0;
    float fray = (PixelLightHash(floor(positionWS.xy * 16)) - 0.5) * PIXEL_LIGHT_NOISE;
    float time = _Time.y;
    for (int i = 0; i < (int)_PixelLightCount; i++)
    {
        float4 source = _PixelLightPositions[i];
        float seed = PixelLightHash(source.xy) * 100;
        float pulse = 1 + PIXEL_LIGHT_PULSE * sin(time * PIXEL_LIGHT_PULSE_SPEED + seed);
        float tick = floor(time * PIXEL_LIGHT_FLICKER_RATE);
        float flicker = 1 - PIXEL_LIGHT_FLICKER * PixelLightHash(float2(tick, seed)) * PixelLightHash(float2(seed, tick));
        float reach = distance(positionWS, source.xyz) / (source.w * pulse) + fray;
        float band = ceil(saturate(1 - reach) * PIXEL_LIGHT_BANDS) / PIXEL_LIGHT_BANDS;
        light += _PixelLightColors[i].rgb * band * flicker;
    }
    return light;
}

// The lit colour at the time of day: multiplied by the daylight colour, once everything else is lit, and brightened by
// local lights as far as the day is dark: not at all under white daylight, fully under black.
half3 PixelDaylit(half3 color, float3 positionWS)
{
    half3 daylight = lerp(half3(1, 1, 1), _PixelDaylight.rgb, _PixelDaylight.a);
    half darkness = 1 - max(daylight.r, max(daylight.g, daylight.b));
    return color * min(daylight + PixelLocalLight(positionWS) * darkness, 1);
}

// Same as PixelDaylit, blending toward unlit self-emission (boost > 1 prepares HDR values for future bloom).
half3 PixelDaylitEmissive(half3 color, float3 positionWS, half emission, half boost)
{
    half3 lit = PixelDaylit(color, positionWS);
    return lerp(lit, color * max(1, boost), saturate(emission));
}

half3 PixelGroundShadow(float2 positionWS)
{
    int2 p = int2(floor((positionWS - _WorldOrigin.xy) * 16));
    float coverage = (4 * LOAD_TEXTURE2D(_PixelShadowMap, p).r
        + LOAD_TEXTURE2D(_PixelShadowMap, p + int2(1, 0)).r
        + LOAD_TEXTURE2D(_PixelShadowMap, p - int2(1, 0)).r
        + LOAD_TEXTURE2D(_PixelShadowMap, p + int2(0, 1)).r
        + LOAD_TEXTURE2D(_PixelShadowMap, p - int2(0, 1)).r) / 8;
    return lerp(1, _PixelShadowTint.rgb, coverage);
}

// Whether terrain or a proxy fills the given height at a ground point (in world space).
bool PixelBlocked(float2 ground, float height)
{
    float2 map = ground - _WorldOrigin.xy;
    if (LOAD_TEXTURE2D(_PixelHeightMap, int2(floor(map * 16))).r > height + 0.001) return true;
    float2 occluder = LOAD_TEXTURE2D(_PixelOccluderMap, int2(floor(map * 16))).rg;
    return height > occluder.x && height < occluder.y;
}

// Whether a surface faces the light that casts shadows. Authored colours are the colours in full sun: a face turned from
// that light would only be shadowed by its own body, so it keeps its colour and the shading light alone decides whether
// it takes the away tint.
bool PixelFacesShadowLight(float3 normalWS)
{
    return dot(normalWS, float3(-_PixelShadowMarch.xy, -1)) > 0;
}

// Whether a point anywhere above the terrain is shadowed: marches towards the sun over the height field and the occluder
// field until the ray rises above everything. Used for upright sprites, whose texels stand at different heights.
bool PixelInShadowAt(float3 positionWS, float2 reach, float step)
{
    float height = -positionWS.z;
    if (step <= 0) return false;
    [loop]
    for (float rise = step; rise < _PixelShadowMarch.z - height; rise += step)
    {
        if (PixelBlocked(positionWS.xy - reach * rise, height + rise))
            return true;
    }
    return false;
}

bool PixelInShadowAt(float3 positionWS)
{
    return PixelInShadowAt(positionWS, _PixelShadowMarch.xy, _PixelShadowMarch.w);
}

// Marks drawn on tile tops where the terrain changes height next to them. They are an art layer in the style of
// top-down cliff tilesets rather than strict geometry:
// - the top of a drop to the north, east or west gets a dark outline on its border and a light lip inside it, both
//   measured as distances to the lower ground (diagonal neighbours included), so corners come out rounded;
// - the top of a drop to the south gets a one-texel lip; its cliff face shows below;
// - lower ground beside higher ground to the east or west shows that cliff's side as a rock band with a dark outer line,
//   since the projection itself shows those faces edge-on;
// - lower ground at the foot of a cliff to the north gets a shadow band.
// Lip and side widths vary by a texel along the border, so edges look drawn rather than ruled.
#define PIXEL_EDGE_NONE 0
#define PIXEL_EDGE_LIP 1
#define PIXEL_EDGE_OUTLINE 2
#define PIXEL_EDGE_FOOT 3
#define PIXEL_EDGE_SIDE_LIT 4   // the side of higher ground to the east, facing west
#define PIXEL_EDGE_SIDE_AWAY 5  // the side of higher ground to the west, facing east
#define PIXEL_EDGE_SIDE_LINE 6  // the outer line of a side

// Widths in texels: the lip includes the outline, the side its outer line.
#define PIXEL_LIP_TEXELS 3
#define PIXEL_SIDE_TEXELS 6
#define PIXEL_FOOT_TEXELS 3

float PixelHash(int2 p)
{
    uint h = (uint)p.x * 73856093u ^ (uint)p.y * 19349663u;
    h ^= h >> 13;
    h *= 0x5bd1e995u;
    h ^= h >> 15;
    return (h & 0xffffu) / 65535.0;
}

// A gust takes a few seconds to pass each point, with a quiet interval before the next front.
float CoastalGust(float2 texel, float seconds)
{
    float along = dot(texel, float2(0.86, 0.51));
    float across = dot(texel, float2(-0.51, 0.86));
    float clock = (seconds - along / 19 + sin(across / 49) * 0.9) / 15;
    float age = frac(clock) * 15;
    float strength = lerp(0.7, 1, PixelHash(int2((int)floor(clock), 391)));
    return strength * smoothstep(0, 0.65, age) * (1 - smoothstep(0.9, 3.4, age));
}

// Height of a tile's top at a point inside it (local, 0 to 1 from its south-west corner), as WorldMaps.HeightAt.
// Outside the maps counts as the given fallback.
float PixelHeightOr(int2 tile, float2 local, float fallback)
{
    uint width, height;
    _PixelLevelMap.GetDimensions(width, height);
    if (tile.x < 0 || tile.y < 0 || tile.x >= (int)width || tile.y >= (int)height) return fallback;
    float2 data = LOAD_TEXTURE2D(_PixelLevelMap, tile).rg * 255;
    int slope = (int)round(data.y);
    if (slope == 255) return 1;                          // sea counts as beach height, so beaches meet it unmarked
    if (slope == 1) return data.x + local.y * 0.5;       // rises north, lower half
    if (slope == 2) return data.x + 0.5 + local.y * 0.5; // rises north, upper half
    if (slope == 3) return data.x + local.x;             // rises east
    if (slope == 4) return data.x + 1 - local.x;         // rises west
    return data.x;
}

// Which mark a top texel at a world position takes. It compares the tile's height with each of its eight neighbours'
// at the point of their shared border nearest the texel, so ramps join their neighbours without a mark. Outside the
// maps counts as the same height.
int PixelLevelEdge(float2 positionWS)
{
    float2 map = positionWS - _WorldOrigin.xy;
    int2 tile = int2(floor(map));
    int2 worldTexel = int2(floor(map * 16));
    float2 centre = (worldTexel - tile * 16) + 0.5;
    float2 along = centre / 16;
    // A small margin keeps equal float heights from counting as steps.
    const float margin = 0.01;

    float lip = 99, southLip = 99, side = 99, foot = 99;
    bool sideAway = false;
    [unroll]
    for (int dy = -1; dy <= 1; dy++)
    [unroll]
    for (int dx = -1; dx <= 1; dx++)
    {
        if (dx == 0 && dy == 0) continue;
        int2 offset = int2(dx, dy);
        float2 border = float2(dx < 0 ? 0 : dx > 0 ? 1 : along.x, dy < 0 ? 0 : dy > 0 ? 1 : along.y);
        float own = PixelHeightOr(tile, border, 0);
        float difference = PixelHeightOr(tile + offset, border - offset, own) - own;
        float2 low = offset * 16;
        float distance = length(max(max(low - centre, centre - (low + 16)), 0));
        if (difference < -margin)
        {
            if (dx == 0 && dy < 0) southLip = min(southLip, distance);
            else lip = min(lip, distance);
        }
        else if (difference > margin)
        {
            if (dx != 0 && dy == 0 && distance < side)
            {
                side = distance;
                sideAway = dx < 0;
            }

            if (dx == 0 && dy > 0) foot = min(foot, distance);
        }
    }

    float wobble = PixelHash(worldTexel >> 1);
    float lipWidth = PIXEL_LIP_TEXELS - (wobble < 0.25 ? 1 : 0);
    float sideWidth = PIXEL_SIDE_TEXELS + (wobble < 0.3 ? -1 : wobble > 0.75 ? 1 : 0);
    if (lip < 1) return PIXEL_EDGE_OUTLINE;
    if (lip < lipWidth) return PIXEL_EDGE_LIP;
    if (southLip < 1) return PIXEL_EDGE_LIP;
    if (side < sideWidth) return side >= sideWidth - 1 ? PIXEL_EDGE_SIDE_LINE : sideAway ? PIXEL_EDGE_SIDE_AWAY : PIXEL_EDGE_SIDE_LIT;
    if (foot < PIXEL_FOOT_TEXELS) return PIXEL_EDGE_FOOT;
    return PIXEL_EDGE_NONE;
}

// Lights a top texel that takes the given mark. Unmarked flat tops read the baked cast shadow; ramps are traced for cast
// shadow from just off their surface. Side marks light the color they are given as a cliff face: the ground shader
// passes rock from the cliff sheet there.
half3 PixelLightMarkedTop(half3 color, int edge, float3 positionWS, float3 normalWS, half3 lipTint, half3 outlineTint)
{
    if (edge == PIXEL_EDGE_LIP) return saturate(color * lipTint);
    if (edge == PIXEL_EDGE_OUTLINE || edge == PIXEL_EDGE_SIDE_LINE) return color * outlineTint;
    if (edge == PIXEL_EDGE_FOOT) return color * _PixelShadowTint.rgb;
    if (edge == PIXEL_EDGE_SIDE_AWAY) return color * _PixelAwayTint.rgb;
    if (edge == PIXEL_EDGE_SIDE_LIT) return color;
    if (normalWS.z > -0.99)
        return PixelFacesShadowLight(normalWS) && PixelInShadowAt(positionWS + normalWS * 0.01) ? color * _PixelShadowTint.rgb : color;
    return color * PixelGroundShadow(positionWS.xy);
}

// Lights a top texel with the mark it takes (PixelLevelEdge).
half3 PixelLightTop(half3 color, float3 positionWS, float3 normalWS, half3 lipTint, half3 outlineTint)
{
    return PixelLightMarkedTop(color, PixelLevelEdge(positionWS.xy), positionWS, normalWS, lipTint, outlineTint);
}

// Fades a cut-out texel by an ordered 4x4 dither on screen pixels instead of blending, so faded sprites keep whole
// texels and still write depth: an alpha of a half keeps every second pixel.
void PixelDitherClip(half alpha, float4 positionCS)
{
    static const float bayer[16] = { 0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5 };
    int2 pixel = int2(positionCS.xy) & 3;
    clip(alpha - (bayer[pixel.y * 4 + pixel.x] + 0.5) / 16);
}

// Loads the texel of a texture at a UV without filtering.
float4 PixelLoad(Texture2D source, float2 uv)
{
    uint width, height;
    source.GetDimensions(width, height);
    return LOAD_TEXTURE2D(source, int2(floor(uv * float2(width, height))));
}

#endif
