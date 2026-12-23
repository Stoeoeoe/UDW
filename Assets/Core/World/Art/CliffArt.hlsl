// The painted cliffs Vulcanus bakes (CliffBakeImporter): the colours are the art's own in full sun, and the game's light
// adds only cast shadows and the time of day. Included by the face and the shade shader.
#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
#include "World.hlsl"

TEXTURE2D(_MainTex);
TEXTURE2D(_NormalTex);

struct Attributes
{
    float4 positionOS : POSITION;
    float2 uv : TEXCOORD0;
};

struct Varyings
{
    float4 positionCS : SV_POSITION;
    float2 uv : TEXCOORD0;
    float3 positionWS : TEXCOORD1;
};

Varyings Vertex(Attributes input)
{
    Varyings output;
    output.positionWS = TransformObjectToWorld(input.positionOS.xyz);
    output.positionCS = TransformWorldToHClip(output.positionWS);
    output.uv = input.uv;
    return output;
}

// The colour in the light. A face turned from the shadow light keeps its colour, as the rock does: only its own body
// would shadow it.
half3 CliffLit(half3 color, Varyings input)
{
    // East, north and up; the world's height runs along -z.
    float3 baked = PixelLoad(_NormalTex, input.uv).rgb * 2 - 1;
    float3 normalWS = normalize(float3(baked.x, baked.y, -baked.z));
    if (PixelFacesShadowLight(normalWS) && PixelInShadowAt(input.positionWS + normalWS * 0.125))
        color *= _PixelShadowTint.rgb;
    return PixelDaylit(color, input.positionWS);
}
