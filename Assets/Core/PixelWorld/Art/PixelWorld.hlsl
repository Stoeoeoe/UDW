// Shared stepped lighting for the pixel world. PixelWorldLook sets these globals.
// Light never varies smoothly: a texel is lit, turned away from the sun, or in a cast shadow, and the two darker
// steps multiply its color by a fixed cool tint.
#ifndef PIXEL_WORLD_INCLUDED
#define PIXEL_WORLD_INCLUDED

TEXTURE2D(_PixelShadowMap);    // baked terrain shadows on tile tops, 16 texels per tile
TEXTURE2D(_PixelLevelMap);     // terrain level per tile
TEXTURE2D(_PixelOccluderMap);  // proxy bottom (r) and top (g) height, 16 texels per tile
float4 _PixelShadowMarch;      // xy: shadow reach per level, z: highest point, w: march step in levels
float4 _PixelSunDirection;     // direction towards the sun
half4 _PixelAwayTint;          // faces turned away from the sun
half4 _PixelShadowTint;        // tops inside a cast shadow
float4 _PixelWorldOrigin;      // xy: world position of the maps' south-west corner

bool PixelInCastShadow(float2 positionWS)
{
    float2 map = positionWS - _PixelWorldOrigin.xy;
    return LOAD_TEXTURE2D(_PixelShadowMap, int2(floor(map * 16))).r > 0.5;
}

// Whether terrain or a proxy fills the given height at a ground point (in world space).
bool PixelBlocked(float2 ground, float height)
{
    float2 map = ground - _PixelWorldOrigin.xy;
    if (LOAD_TEXTURE2D(_PixelLevelMap, int2(floor(map))).r * 255 > height + 0.001) return true;
    float2 occluder = LOAD_TEXTURE2D(_PixelOccluderMap, int2(floor(map * 16))).rg;
    return height > occluder.x && height < occluder.y;
}

// Whether a point anywhere above the terrain is shadowed: marches towards the sun over the level map and the occluder
// field until the ray rises above everything. Used for upright sprites, whose texels stand at different heights.
bool PixelInShadowAt(float3 positionWS)
{
    float height = -positionWS.z;
    float step = _PixelShadowMarch.w;
    if (step <= 0) return false;
    [loop]
    for (float rise = step; rise < _PixelShadowMarch.z - height; rise += step)
    {
        if (PixelBlocked(positionWS.xy - _PixelShadowMarch.xy * rise, height + rise))
            return true;
    }
    return false;
}

// Marks on a tile top where the terrain changes level next to it, so every border of a plateau reads as a step: west
// and east drops get a narrow side face inside the top with an outline on the border (the projection shows those faces
// edge-on), a north drop an outline, a south drop a light lip over its cliff face, and the foot of a cliff a dark line.
#define PIXEL_EDGE_NONE 0
#define PIXEL_EDGE_AWAY 1
#define PIXEL_EDGE_SHADOW 2
#define PIXEL_EDGE_LIP 3
#define PIXEL_EDGE_OUTLINE 4

// Widths in texels of the marks along level changes.
#define PIXEL_SIDE_TEXELS 3
#define PIXEL_LINE_TEXELS 1
#define PIXEL_LIP_TEXELS 1
#define PIXEL_FOOT_TEXELS 2

// The level of a tile; outside the maps counts as the given fallback.
float PixelLevelOr(int2 tile, float fallback)
{
    uint width, height;
    _PixelLevelMap.GetDimensions(width, height);
    if (tile.x < 0 || tile.y < 0 || tile.x >= (int)width || tile.y >= (int)height) return fallback;
    return LOAD_TEXTURE2D(_PixelLevelMap, tile).r * 255;
}

// Which mark a top texel at a world position takes. Outside the maps counts as the same level.
int PixelLevelEdge(float2 positionWS)
{
    float2 map = positionWS - _PixelWorldOrigin.xy;
    int2 tile = int2(floor(map));
    int2 texel = int2(floor(frac(map) * 16));
    float own = PixelLevelOr(tile, 0);
    float west = PixelLevelOr(tile + int2(-1, 0), own);
    float east = PixelLevelOr(tile + int2(1, 0), own);
    float north = PixelLevelOr(tile + int2(0, 1), own);
    float south = PixelLevelOr(tile + int2(0, -1), own);

    // The texel on the very border is the outline, the texels inside it the face or shadow.
    if (west < own && texel.x < PIXEL_SIDE_TEXELS) return texel.x == 0 ? PIXEL_EDGE_OUTLINE : PIXEL_EDGE_AWAY;
    if (east < own && texel.x >= 16 - PIXEL_SIDE_TEXELS) return texel.x == 15 ? PIXEL_EDGE_OUTLINE : PIXEL_EDGE_AWAY;
    if (north < own && texel.y >= 16 - PIXEL_LINE_TEXELS) return PIXEL_EDGE_OUTLINE;
    if (north > own && texel.y >= 16 - PIXEL_FOOT_TEXELS) return texel.y == 15 ? PIXEL_EDGE_OUTLINE : PIXEL_EDGE_SHADOW;
    if (south < own && texel.y < PIXEL_LIP_TEXELS) return PIXEL_EDGE_LIP;
    return PIXEL_EDGE_NONE;
}

// Lights a top texel: its level mark if it has one, otherwise the baked cast shadow.
half3 PixelLightTop(half3 color, float2 positionWS, half3 lipTint, half3 outlineTint)
{
    int edge = PixelLevelEdge(positionWS);
    if (edge == PIXEL_EDGE_AWAY) return color * _PixelAwayTint.rgb;
    if (edge == PIXEL_EDGE_SHADOW) return color * _PixelShadowTint.rgb;
    if (edge == PIXEL_EDGE_OUTLINE) return color * outlineTint;
    if (edge == PIXEL_EDGE_LIP) return saturate(color * lipTint);
    return PixelInCastShadow(positionWS) ? color * _PixelShadowTint.rgb : color;
}

// Loads the texel of a texture at a UV without filtering.
float4 PixelLoad(Texture2D source, float2 uv)
{
    uint width, height;
    source.GetDimensions(width, height);
    return LOAD_TEXTURE2D(source, int2(floor(uv * float2(width, height))));
}

#endif
