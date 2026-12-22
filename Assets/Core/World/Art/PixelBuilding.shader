// Draws a building baked by Vulcanus: its mesh's texture coordinates point at the baked image, which holds the colours
// and lines as the game camera sees them, and at the normal image, which holds each pixel's surface normal. The light
// steps as in World/Lit: a pixel turned away from the sun takes the away tint, the rest are traced towards the sun for
// cast shadows from just in front of the surface. Transparent pixels are cut out.
Shader "World/Building"
{
    Properties
    {
        [NoScaleOffset] _MainTex ("Colour", 2D) = "white" {}
        [NoScaleOffset] _NormalTex ("Normals (east, north, up)", 2D) = "gray" {}
        _ShadowLift ("Levels above the surface its shadows are looked for", Float) = 0
        _LowestLevel ("Level below which nothing is drawn (rock under the sea has its own shader)", Float) = -1000
    }

    SubShader
    {
        Tags { "RenderType" = "TransparentCutout" "RenderPipeline" = "UniversalPipeline" "Queue" = "AlphaTest" }
        Cull Off

        Pass
        {
            Name "PixelBuilding"
            Tags { "LightMode" = "UniversalForward" }

            HLSLPROGRAM
            #pragma vertex Vertex
            #pragma fragment Fragment
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
            #include "World.hlsl"

            TEXTURE2D(_MainTex);
            TEXTURE2D(_NormalTex);

            CBUFFER_START(UnityPerMaterial)
                float _ShadowLift, _LowestLevel;
            CBUFFER_END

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

            half4 Fragment(Varyings input) : SV_Target
            {
                half4 color = PixelLoad(_MainTex, input.uv);
                clip(min(color.a - 0.5, -input.positionWS.z - _LowestLevel));
                // East, north and up; the world's height runs along -z.
                float3 baked = PixelLoad(_NormalTex, input.uv).rgb * 2 - 1;
                float3 normalWS = normalize(float3(baked.x, baked.y, -baked.z));
                if (dot(normalWS, _PixelSunDirection.xyz) <= 0)
                    color.rgb *= _PixelAwayTint.rgb;
                // Start two texels off the surface so the building does not shadow itself in the occluder field.
                else if (PixelInShadowAt(input.positionWS + normalWS * 0.125 - float3(0, 0, _ShadowLift)))
                    color.rgb *= _PixelShadowTint.rgb;
                return half4(PixelDaylit(color.rgb, input.positionWS), 1);
            }
            ENDHLSL
        }
    }
}
